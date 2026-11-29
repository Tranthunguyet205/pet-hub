import { IsDateString, IsOptional, IsEnum, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { BookingType } from '@prisma/client';

export class QueryAvailabilityDto {
  @ApiProperty({
    description: 'Ngày cần kiểm tra (YYYY-MM-DD)',
    example: '2026-11-15',
  })
  @IsDateString()
  date: string;

  @ApiProperty({
    description: 'Loại booking (GROOMING hoặc BOARDING)',
    enum: BookingType,
    required: false,
  })
  @IsOptional()
  @IsEnum(BookingType)
  bookingType?: BookingType;

  @ApiProperty({
    description:
      'Bỏ qua đơn này khi đếm chỗ. Dùng khi đang đổi lịch cho chính đơn đó — nếu không nó sẽ tự chiếm chỗ của mình và báo hết chỗ.',
    example: 5,
    required: false,
  })
  @Type(() => Number)
  @IsInt({ message: 'excludeBookingId phải là số nguyên' })
  @IsOptional()
  excludeBookingId?: number;
}
