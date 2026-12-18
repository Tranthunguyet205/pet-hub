import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class QueryRevenueReportDto {
  @ApiPropertyOptional({
    description: 'Năm cần báo cáo. Mặc định là năm hiện tại (giờ VN).',
    example: 2026,
  })
  @Type(() => Number)
  @IsInt({ message: 'year phải là số nguyên' })
  @Min(2000, { message: 'year tối thiểu là 2000' })
  @Max(2100, { message: 'year tối đa là 2100' })
  @IsOptional()
  year?: number;
}
