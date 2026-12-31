import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateReviewDto {
  @ApiProperty({ description: 'ID đơn đặt lịch đã hoàn thành', example: 1 })
  @IsInt({ message: 'bookingId phải là số nguyên' })
  bookingId: number;

  @ApiProperty({ description: 'Số sao (1 đến 5)', example: 5, minimum: 1, maximum: 5 })
  @IsInt({ message: 'rating phải là số nguyên' })
  @Min(1, { message: 'rating tối thiểu là 1 sao' })
  @Max(5, { message: 'rating tối đa là 5 sao' })
  rating: number;

  @ApiPropertyOptional({
    description: 'Nhận xét của chủ nuôi',
    example: 'Nhân viên chăm sóc rất tốt.',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString({ message: 'comment phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'comment không được vượt quá 1000 ký tự' })
  comment?: string;
}
