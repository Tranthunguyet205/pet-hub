import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { BookingType, PaymentMethod, PaymentStatus } from '@prisma/client';

export class QueryInvoiceDto {
  @ApiPropertyOptional({ description: 'Số trang (bắt đầu từ 1)', default: 1 })
  @Type(() => Number)
  @IsInt({ message: 'Page phải là số nguyên' })
  @Min(1, { message: 'Page tối thiểu là 1' })
  @IsOptional()
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Số bản ghi trên một trang', default: 10 })
  @Type(() => Number)
  @IsInt({ message: 'Limit phải là số nguyên' })
  @Min(1, { message: 'Limit tối thiểu là 1' })
  @Max(100, { message: 'Limit tối đa là 100' })
  @IsOptional()
  limit?: number = 10;

  @ApiPropertyOptional({
    description: 'Lọc theo trạng thái thanh toán',
    enum: PaymentStatus,
  })
  @IsEnum(PaymentStatus, {
    message: 'paymentStatus phải là một trong các giá trị: UNPAID, PAID, REFUNDED',
  })
  @IsOptional()
  paymentStatus?: PaymentStatus;

  @ApiPropertyOptional({
    description: 'Lọc theo phương thức thanh toán',
    enum: PaymentMethod,
  })
  @IsEnum(PaymentMethod, {
    message: 'paymentMethod phải là một trong các giá trị: CASH, BANK_TRANSFER, ONLINE',
  })
  @IsOptional()
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ description: 'Lọc theo loại đơn', enum: BookingType })
  @IsEnum(BookingType, { message: 'bookingType phải là GROOMING hoặc BOARDING' })
  @IsOptional()
  bookingType?: BookingType;

  @ApiPropertyOptional({
    description: 'Từ khóa tìm kiếm: tên thú cưng, tên/SĐT/email khách hàng, hoặc mã đơn (số)',
    example: 'Milo',
  })
  @IsString({ message: 'search phải là chuỗi ký tự' })
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    description:
      'Hóa đơn xuất (trả thú cưng) từ thời điểm này. YYYY-MM-DD được hiểu là 00:00 giờ VN.',
    example: '2026-12-01',
  })
  @IsDateString({}, { message: 'from phải là chuỗi ngày hợp lệ' })
  @IsOptional()
  from?: string;

  @ApiPropertyOptional({
    description: 'Hóa đơn xuất đến thời điểm này. YYYY-MM-DD được hiểu là hết ngày đó giờ VN.',
    example: '2026-12-31',
  })
  @IsDateString({}, { message: 'to phải là chuỗi ngày hợp lệ' })
  @IsOptional()
  to?: string;
}
