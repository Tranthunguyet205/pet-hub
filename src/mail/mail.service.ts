import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;

  constructor(private readonly configService: ConfigService) {}

  /**
   * Khởi tạo hoặc trả về Nodemailer transporter từ biến môi trường SMTP_*
   */
  private getTransporter(): Transporter {
    if (this.transporter) {
      return this.transporter;
    }

    const host = this.configService.get<string>('SMTP_HOST', 'smtp.gmail.com');
    const rawPort = this.configService.get<string>('SMTP_PORT', '587');
    const port = Number.parseInt(rawPort, 10) || 587;
    const user = this.configService.get<string>('SMTP_USER');
    const pass = this.configService.get<string>('SMTP_PASS');

    if (!user || !pass) {
      this.logger.error('Thiếu cấu hình SMTP_USER hoặc SMTP_PASS trong biến môi trường');
      throw new InternalServerErrorException(
        'Dịch vụ gửi email chưa được cấu hình',
      );
    }

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass,
      },
    });

    return this.transporter;
  }

  /**
   * Escape các ký tự HTML đặc biệt để tránh chèn mã HTML vào nội dung email
   */
  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Gửi email chứa mã OTP 6 chữ số để đặt lại mật khẩu
   */
  async sendPasswordResetOtp(
    to: string,
    otp: string,
    fullName?: string,
  ): Promise<void> {
    const transporter = this.getTransporter();
    const defaultFrom = this.configService.get<string>('SMTP_USER', '');
    const from = this.configService.get<string>('SMTP_FROM') || defaultFrom;
    const recipientName = fullName?.trim() || 'bạn';
    const safeName = this.escapeHtml(recipientName);

    const subject = '[PetHub] Mã OTP đặt lại mật khẩu';
    const text = [
      `Xin chào ${recipientName},`,
      '',
      'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản PetHub của bạn.',
      `Mã OTP xác nhận của bạn là: ${otp}`,
      '',
      'Mã OTP này có hiệu lực trong vòng 15 phút và chỉ sử dụng được một lần.',
      'Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.',
    ].join('\n');

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #1f2937;">
        <h2 style="color: #0f766e;">PetHub - Đặt lại mật khẩu</h2>
        <p>Xin chào <strong>${safeName}</strong>,</p>
        <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản PetHub của bạn.</p>
        <p>Mã OTP xác nhận của bạn là:</p>
        <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #f3f4f6; border-radius: 8px; text-align: center; margin: 16px 0; color: #111827;">
          ${otp}
        </div>
        <p>Mã OTP này có hiệu lực trong vòng <strong>15 phút</strong> và chỉ sử dụng được một lần.</p>
        <p style="color: #6b7280; font-size: 13px;">Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.</p>
      </div>
    `;

    try {
      await transporter.sendMail({
        from,
        to,
        subject,
        text,
        html,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Không thể gửi email OTP tới ${to}: ${message}`);
      throw new InternalServerErrorException(
        'Không thể gửi email đặt lại mật khẩu, vui lòng thử lại sau',
      );
    }
  }
}
