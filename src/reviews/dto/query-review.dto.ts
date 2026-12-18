import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class QueryReviewDto {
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

  @ApiPropertyOptional({ description: 'Lọc theo số sao (1-5)', example: 5 })
  @Type(() => Number)
  @IsInt({ message: 'rating phải là số nguyên' })
  @Min(1, { message: 'rating tối thiểu là 1' })
  @Max(5, { message: 'rating tối đa là 5' })
  @IsOptional()
  rating?: number;

  @ApiPropertyOptional({
    description: 'Lọc theo đơn đặt lịch (dùng để kiểm tra đơn đã được đánh giá chưa)',
    example: 1,
  })
  @Type(() => Number)
  @IsInt({ message: 'bookingId phải là số nguyên' })
  @IsOptional()
  bookingId?: number;

  @ApiPropertyOptional({ description: 'Lọc đánh giá của các đơn có dịch vụ này', example: 2 })
  @Type(() => Number)
  @IsInt({ message: 'serviceId phải là số nguyên' })
  @IsOptional()
  serviceId?: number;

  @ApiPropertyOptional({ description: 'Lọc đánh giá của các đơn có nhân viên này làm', example: 3 })
  @Type(() => Number)
  @IsInt({ message: 'staffId phải là số nguyên' })
  @IsOptional()
  staffId?: number;

  @ApiPropertyOptional({
    description: 'Từ khóa: tên khách hàng, tên thú cưng hoặc nội dung nhận xét',
    example: 'Milo',
  })
  @IsString({ message: 'search phải là chuỗi ký tự' })
  @IsOptional()
  search?: string;
}
