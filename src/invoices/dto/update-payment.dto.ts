import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { PaymentMethod, PaymentStatus } from '@prisma/client';

/** Các trạng thái được phép chuyển tới qua API thanh toán */
export const PAYMENT_TARGET_STATUSES = [PaymentStatus.PAID, PaymentStatus.REFUNDED] as const;

export class UpdatePaymentDto {
  @ApiProperty({
    description:
      'PAID: ghi nhận khách đã thanh toán (chỉ từ UNPAID). REFUNDED: hoàn tiền (chỉ từ PAID).',
    enum: PAYMENT_TARGET_STATUSES,
    example: PaymentStatus.PAID,
  })
  @IsIn(PAYMENT_TARGET_STATUSES, {
    message: 'paymentStatus phải là PAID hoặc REFUNDED',
  })
  paymentStatus: (typeof PAYMENT_TARGET_STATUSES)[number];

  @ApiPropertyOptional({
    description: 'Phương thức thanh toán. Bắt buộc khi paymentStatus = PAID.',
    enum: PaymentMethod,
    example: PaymentMethod.CASH,
  })
  @ValidateIf((dto: UpdatePaymentDto) => dto.paymentStatus === PaymentStatus.PAID)
  @IsEnum(PaymentMethod, {
    message: 'paymentMethod phải là một trong các giá trị: CASH, BANK_TRANSFER, ONLINE',
  })
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({
    description: 'Ghi chú thanh toán (mã giao dịch, lý do hoàn tiền...)',
    example: 'CK Vietcombank, mã GD 123456',
    maxLength: 500,
  })
  @IsOptional()
  @IsString({ message: 'paymentNote phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'paymentNote không được vượt quá 500 ký tự' })
  paymentNote?: string;
}
