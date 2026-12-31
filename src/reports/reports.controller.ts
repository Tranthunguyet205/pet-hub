import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { QueryRevenueReportDto } from './dto/query-revenue-report.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  /**
   * GET /api/reports/revenue?year=2026
   * Báo cáo doanh thu theo tháng (ADMIN)
   */
  @Get('revenue')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Báo cáo doanh thu theo tháng (Admin Only)',
    description:
      'Doanh thu 12 tháng của một năm (tách Grooming / Boarding), tổng năm, so với năm trước ' +
      'và cơ cấu theo phương thức thanh toán. Doanh thu tính giống Dashboard: đơn COMPLETED, ' +
      'chưa hoàn tiền, theo tháng trả thú cưng (giờ VN).',
  })
  @ApiResponse({ status: 200, description: 'Báo cáo doanh thu.' })
  @ApiResponse({ status: 403, description: 'Yêu cầu Role ADMIN.' })
  getRevenue(@Query() query: QueryRevenueReportDto) {
    return this.reportsService.getRevenueReport(query.year);
  }
}
