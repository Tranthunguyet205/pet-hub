import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { extractCookieValue } from './strategies/jwt.strategy';

const ACCESS_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private buildCookieOptions(maxAgeMs: number): CookieOptions {
    const isProduction = process.env.NODE_ENV === 'production';
    const secure =
      process.env.COOKIE_SECURE !== undefined
        ? process.env.COOKIE_SECURE === 'true'
        : isProduction;
    const rawSameSite = (process.env.COOKIE_SAME_SITE ?? '').toLowerCase();
    const sameSite: 'lax' | 'strict' | 'none' =
      rawSameSite === 'strict' || rawSameSite === 'none' || rawSameSite === 'lax'
        ? rawSameSite
        : secure
          ? 'none'
          : 'lax';

    return {
      httpOnly: true,
      secure,
      sameSite,
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  /**
   * POST /api/auth/login
   * Đăng nhập bằng Email và Password
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đăng nhập tài khoản',
    description:
      'Xác thực email và mật khẩu, cấp cặp JWT Access Token (1 ngày) và Refresh Token (30 ngày) qua HttpOnly cookie và JSON response.',
  })
  @ApiResponse({
    status: 200,
    description: 'Đăng nhập thành công, trả về access token, refresh token và profile user.',
  })
  @ApiResponse({
    status: 400,
    description: 'Dữ liệu đầu vào không hợp lệ (Validation Error).',
  })
  @ApiResponse({
    status: 401,
    description: 'Email hoặc mật khẩu không chính xác / Tài khoản bị khóa.',
  })
  @ApiResponse({
    status: 429,
    description: 'Quá nhiều lần đăng nhập thất bại.',
  })
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(loginDto, req.ip);
    res.cookie(
      'accessToken',
      result.accessToken,
      this.buildCookieOptions(ACCESS_COOKIE_MAX_AGE_MS),
    );
    res.cookie(
      'refreshToken',
      result.refreshToken,
      this.buildCookieOptions(REFRESH_COOKIE_MAX_AGE_MS),
    );
    return result;
  }

  /**
   * POST /api/auth/refresh
   * Cấp Access Token mới từ Refresh Token
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Làm mới Access Token',
    description: 'Xác thực Refresh Token (từ HttpOnly cookie hoặc body) và cấp Access Token mới.',
  })
  @ApiResponse({
    status: 200,
    description: 'Cấp Access Token mới thành công và cập nhật cookie accessToken.',
  })
  @ApiResponse({
    status: 401,
    description: 'Refresh Token không hợp lệ, đã hết hạn hoặc tài khoản bị vô hiệu hóa.',
  })
  async refresh(
    @Body() refreshTokenDto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token =
      refreshTokenDto.refreshToken || extractCookieValue(req, 'refreshToken') || undefined;
    const result = await this.authService.refreshToken(token);
    res.cookie(
      'accessToken',
      result.accessToken,
      this.buildCookieOptions(ACCESS_COOKIE_MAX_AGE_MS),
    );
    return result;
  }

  /**
   * POST /api/auth/logout
   * Đăng xuất và xóa HttpOnly cookies xác thực
   */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đăng xuất tài khoản',
    description: 'Xóa HttpOnly cookie accessToken và refreshToken phía trình duyệt.',
  })
  @ApiResponse({
    status: 200,
    description: 'Đăng xuất thành công.',
  })
  async logout(@Res({ passthrough: true }) res: Response) {
    const clearOpts = this.buildCookieOptions(0);
    res.clearCookie('accessToken', { ...clearOpts, maxAge: undefined });
    res.clearCookie('refreshToken', { ...clearOpts, maxAge: undefined });
    return { message: 'Đăng xuất thành công' };
  }

  /**
   * POST /api/auth/forgot-password
   * Gửi mã OTP 6 chữ số về email để đặt lại mật khẩu
   */
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Quên mật khẩu (gửi OTP qua email)',
    description:
      'Gửi mã OTP 6 chữ số (hiệu lực 15 phút) về email đã đăng ký. Luôn trả về 200 để bảo mật thông tin tài khoản.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Yêu cầu đã được xử lý (nếu email tồn tại, mã OTP đã được gửi).',
  })
  @ApiResponse({
    status: 400,
    description: 'Email không đúng định dạng hoặc bị bỏ trống.',
  })
  @ApiResponse({
    status: 429,
    description: 'Yêu cầu gửi OTP quá nhiều lần.',
  })
  async forgotPassword(
    @Body() forgotPasswordDto: ForgotPasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.forgotPassword(forgotPasswordDto, req.ip);
  }

  /**
   * POST /api/auth/reset-password
   * Xác thực OTP và đặt lại mật khẩu mới
   */
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đặt lại mật khẩu bằng mã OTP',
    description:
      'Xác thực mã OTP 6 chữ số còn hiệu lực và cập nhật mật khẩu mới cho tài khoản.',
  })
  @ApiResponse({
    status: 200,
    description: 'Đặt lại mật khẩu thành công.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Dữ liệu không hợp lệ, mã OTP không chính xác hoặc mã OTP đã hết hạn.',
  })
  @ApiResponse({
    status: 429,
    description: 'Nhập sai mã OTP quá số lần cho phép.',
  })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(resetPasswordDto);
  }
}
