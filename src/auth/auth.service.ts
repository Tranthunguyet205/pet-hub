import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

import { toPublicImageUrl } from '../common/utils/image-url.util';

export interface JwtTokenPayload {
  sub: number;
  email: string;
  role: string;
}

interface RateLimitRecord {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

const MAX_OTP_VERIFY_ATTEMPTS = 5;
const OTP_VERIFY_WINDOW_MS = 15 * 60 * 1000;
const OTP_LOCK_MS = 15 * 60 * 1000;

const MAX_FORGOT_PASSWORD_REQUESTS = 5;
const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly loginAttempts = new Map<string, RateLimitRecord>();
  private readonly otpAttempts = new Map<string, RateLimitRecord>();
  private readonly forgotPasswordRequests = new Map<string, RateLimitRecord>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly mailService: MailService,
  ) {}

  private assertNotLocked(
    store: Map<string, RateLimitRecord>,
    key: string,
    message: string,
  ): void {
    const record = store.get(key);
    if (!record) return;

    const now = Date.now();
    if (record.lockedUntil > now) {
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    }

    if (now - record.windowStart > LOGIN_WINDOW_MS) {
      store.delete(key);
    }
  }

  private recordFailure(
    store: Map<string, RateLimitRecord>,
    key: string,
    maxAttempts: number,
    windowMs: number,
    lockMs: number,
  ): number {
    const now = Date.now();
    const existing = store.get(key);

    if (!existing || now - existing.windowStart > windowMs) {
      const next: RateLimitRecord = {
        count: 1,
        windowStart: now,
        lockedUntil: maxAttempts <= 1 ? now + lockMs : 0,
      };
      store.set(key, next);
      return next.count;
    }

    existing.count += 1;
    if (existing.count >= maxAttempts) {
      existing.lockedUntil = now + lockMs;
    }
    return existing.count;
  }

  private getRequiredSecret(envKey: 'JWT_SECRET' | 'JWT_REFRESH_SECRET'): string {
    const secret = this.configService.get<string>(envKey);
    if (!secret || !secret.trim()) {
      throw new Error(`${envKey} chưa được cấu hình trong biến môi trường`);
    }
    return secret;
  }

  /**
   * Đăng nhập bằng Email và Password
   */
  async login(loginDto: LoginDto, clientIp = 'unknown') {
    const { email, password } = loginDto;
    const normalizedEmail = email.toLowerCase().trim();
    const attemptKey = `${normalizedEmail}:${clientIp}`;

    this.assertNotLocked(
      this.loginAttempts,
      attemptKey,
      'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 15 phút.',
    );

    const user = await this.prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        isDelete: false,
      },
    });

    if (!user) {
      this.recordFailure(
        this.loginAttempts,
        attemptKey,
        MAX_LOGIN_ATTEMPTS,
        LOGIN_WINDOW_MS,
        LOGIN_LOCK_MS,
      );
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      this.recordFailure(
        this.loginAttempts,
        attemptKey,
        MAX_LOGIN_ATTEMPTS,
        LOGIN_WINDOW_MS,
        LOGIN_LOCK_MS,
      );
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    this.loginAttempts.delete(attemptKey);

    const payload: JwtTokenPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const accessToken = await this.generateAccessToken(payload);
    const refreshToken = await this.generateRefreshToken(payload);

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phoneNumber: user.phoneNumber,
        avatarUrl: toPublicImageUrl(user.avatarUrl),
        role: user.role,
      },
    };
  }

  /**
   * Cấp Access Token mới từ Refresh Token Stateless
   * Trả về Access Token mới và giữ nguyên Refresh Token cũ theo yêu cầu
   */
  async refreshToken(refreshToken?: string) {
    if (!refreshToken || !refreshToken.trim()) {
      throw new UnauthorizedException('Refresh token không được để trống');
    }

    const refreshSecret = this.getRequiredSecret('JWT_REFRESH_SECRET');

    let payload: JwtTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtTokenPayload>(refreshToken, {
        secret: refreshSecret,
      });
    } catch (err) {
      throw new UnauthorizedException('Refresh token không hợp lệ hoặc đã hết hạn');
    }

    if (!payload || !payload.sub) {
      throw new UnauthorizedException('Payload của Refresh token không hợp lệ');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || user.isDelete) {
      throw new UnauthorizedException('Tài khoản người dùng không hợp lệ hoặc đã bị vô hiệu hóa');
    }

    const newAccessTokenPayload: JwtTokenPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    const newAccessToken = await this.generateAccessToken(newAccessTokenPayload);

    return {
      accessToken: newAccessToken,
      refreshToken, // Trả lại Refresh Token cũ theo yêu cầu
    };
  }

  /**
   * Yêu cầu gửi mã OTP 6 chữ số qua email để đặt lại mật khẩu
   * Luôn trả về thông báo chung để tránh lộ sự tồn tại của email
   */
  async forgotPassword(forgotPasswordDto: ForgotPasswordDto, clientIp = 'unknown') {
    const normalizedEmail = forgotPasswordDto.email.toLowerCase().trim();
    const rateKey = `${normalizedEmail}:${clientIp}`;

    this.assertNotLocked(
      this.forgotPasswordRequests,
      rateKey,
      'Bạn đã yêu cầu gửi OTP quá nhiều lần. Vui lòng thử lại sau 15 phút.',
    );

    const requestCount = this.recordFailure(
      this.forgotPasswordRequests,
      rateKey,
      MAX_FORGOT_PASSWORD_REQUESTS + 1,
      FORGOT_PASSWORD_WINDOW_MS,
      FORGOT_PASSWORD_WINDOW_MS,
    );
    if (requestCount > MAX_FORGOT_PASSWORD_REQUESTS) {
      throw new HttpException(
        'Bạn đã yêu cầu gửi OTP quá nhiều lần. Vui lòng thử lại sau 15 phút.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const genericMessage =
      'Nếu email tồn tại trong hệ thống, mã OTP đặt lại mật khẩu đã được gửi.';

    const user = await this.prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        isDelete: false,
      },
    });

    if (!user) {
      return { message: genericMessage };
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const saltRounds = 10;
    const resetOtpHash = await bcrypt.hash(otp, saltRounds);
    const resetOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        resetOtpHash,
        resetOtpExpiresAt,
      },
    });

    // Reset bộ đếm sai OTP khi cấp mã mới
    this.otpAttempts.delete(normalizedEmail);

    await this.mailService.sendPasswordResetOtp(user.email, otp, user.fullName);

    return { message: genericMessage };
  }

  /**
   * Xác thực mã OTP 6 chữ số và đặt lại mật khẩu mới (chỉ dùng 1 lần)
   */
  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const normalizedEmail = resetPasswordDto.email.toLowerCase().trim();

    this.assertNotLocked(
      this.otpAttempts,
      normalizedEmail,
      'Quá nhiều lần nhập sai mã OTP. Vui lòng yêu cầu mã OTP mới sau 15 phút.',
    );

    const user = await this.prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        isDelete: false,
      },
    });

    if (!user || !user.resetOtpHash || !user.resetOtpExpiresAt) {
      this.recordFailure(
        this.otpAttempts,
        normalizedEmail,
        MAX_OTP_VERIFY_ATTEMPTS,
        OTP_VERIFY_WINDOW_MS,
        OTP_LOCK_MS,
      );
      throw new BadRequestException('Mã OTP không hợp lệ hoặc đã hết hạn');
    }

    if (user.resetOtpExpiresAt <= new Date()) {
      throw new BadRequestException(
        'Mã OTP đã hết hạn, vui lòng yêu cầu mã mới',
      );
    }

    const isOtpValid = await bcrypt.compare(
      resetPasswordDto.otp,
      user.resetOtpHash,
    );
    if (!isOtpValid) {
      const attempts = this.recordFailure(
        this.otpAttempts,
        normalizedEmail,
        MAX_OTP_VERIFY_ATTEMPTS,
        OTP_VERIFY_WINDOW_MS,
        OTP_LOCK_MS,
      );
      if (attempts >= MAX_OTP_VERIFY_ATTEMPTS) {
        // Vô hiệu hóa mã OTP hiện tại khi vượt quá số lần thử sai
        await this.prisma.user.update({
          where: { id: user.id },
          data: { resetOtpHash: null, resetOtpExpiresAt: null },
        });
        throw new HttpException(
          'Quá nhiều lần nhập sai mã OTP. Mã OTP đã bị hủy, vui lòng yêu cầu mã mới sau 15 phút.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new BadRequestException('Mã OTP không chính xác');
    }

    this.otpAttempts.delete(normalizedEmail);

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(
      resetPasswordDto.newPassword,
      saltRounds,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        resetOtpHash: null,
        resetOtpExpiresAt: null,
      },
    });

    return {
      message: 'Đặt lại mật khẩu thành công',
    };
  }

  /**
   * Tạo Access Token (mặc định 1 ngày)
   */
  private async generateAccessToken(payload: JwtTokenPayload): Promise<string> {
    const secret = this.getRequiredSecret('JWT_SECRET');
    const expiresIn = this.configService.get<string>('JWT_ACCESS_EXPIRES_IN', '1d');

    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn,
    });
  }

  /**
   * Tạo Refresh Token (mặc định 30 ngày)
   */
  private async generateRefreshToken(payload: JwtTokenPayload): Promise<string> {
    const secret = this.getRequiredSecret('JWT_REFRESH_SECRET');
    const expiresIn = this.configService.get<string>('JWT_REFRESH_EXPIRES_IN', '30d');

    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn,
    });
  }
}
