import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * POST /api/auth/login
   * Đăng nhập bằng Email và Password
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đăng nhập tài khoản',
    description: 'Xác thực email và mật khẩu, cấp cặp JWT Access Token (1 ngày) và Refresh Token (30 ngày).',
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
  async login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  /**
   * POST /api/auth/refresh
   * Cấp Access Token mới từ Refresh Token
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Làm mới Access Token',
    description: 'Xác thực Refresh Token (Stateless) và cấp một Access Token mới.',
  })
  @ApiResponse({
    status: 200,
    description: 'Cấp Access Token mới thành công và trả lại Refresh Token hiện tại.',
  })
  @ApiResponse({
    status: 401,
    description: 'Refresh Token không hợp lệ, đã hết hạn hoặc tài khoản bị vô hiệu hóa.',
  })
  async refresh(@Body() refreshTokenDto: RefreshTokenDto) {
    return this.authService.refreshToken(refreshTokenDto);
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
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto);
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
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(resetPasswordDto);
  }
}
