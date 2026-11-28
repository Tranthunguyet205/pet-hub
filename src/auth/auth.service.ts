import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

import { toPublicImageUrl } from '../common/utils/image-url.util';

export interface JwtTokenPayload {
  sub: number;
  email: string;
  role: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly mailService: MailService,
  ) {}

  /**
   * Đăng nhập bằng Email và Password
   */
  async login(loginDto: LoginDto) {
    const { email, password } = loginDto;

    const user = await this.prisma.user.findFirst({
      where: {
        email: email.toLowerCase().trim(),
        isDelete: false,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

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
  async refreshToken(refreshTokenDto: RefreshTokenDto) {
    const { refreshToken } = refreshTokenDto;
    const refreshSecret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'pethub_jwt_refresh_secret_key_2026_super_secure',
    );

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
  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const normalizedEmail = forgotPasswordDto.email.toLowerCase().trim();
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

    await this.mailService.sendPasswordResetOtp(user.email, otp, user.fullName);

    return { message: genericMessage };
  }

  /**
   * Xác thực mã OTP 6 chữ số và đặt lại mật khẩu mới (chỉ dùng 1 lần)
   */
  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const normalizedEmail = resetPasswordDto.email.toLowerCase().trim();

    const user = await this.prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        isDelete: false,
      },
    });

    if (!user || !user.resetOtpHash || !user.resetOtpExpiresAt) {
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
      throw new BadRequestException('Mã OTP không chính xác');
    }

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
    const secret = this.configService.get<string>(
      'JWT_SECRET',
      'pethub_jwt_access_secret_key_2026_super_secure',
    );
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
    const secret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'pethub_jwt_refresh_secret_key_2026_super_secure',
    );
    const expiresIn = this.configService.get<string>('JWT_REFRESH_EXPIRES_IN', '30d');

    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn,
    });
  }
}
