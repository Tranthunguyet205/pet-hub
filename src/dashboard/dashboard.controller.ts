import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { DashboardService } from './dashboard.service';

@ApiTags('Dashboard')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  /**
   * GET /api/dashboard/stats
   * Số liệu tổng quan vận hành (Chỉ ADMIN)
   */
  @Get('stats')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Số liệu tổng quan cho Dashboard (Admin Only)',
    description:
      'Đơn hôm nay, doanh thu, công suất phòng, dịch vụ hoàn thành, dịch vụ phổ biến, ' +
      'hiệu suất nhân viên trong tháng và điểm đánh giá trung bình. Ngày/tháng tính theo giờ Việt Nam.',
  })
  @ApiResponse({ status: 200, description: 'Số liệu tổng quan.' })
  @ApiResponse({
    status: 403,
    description: 'Không đủ quyền truy cập (Yêu cầu Role ADMIN).',
  })
  getStats() {
    return this.dashboardService.getStats();
  }
}
