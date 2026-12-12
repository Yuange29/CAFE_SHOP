import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    UseGuards,
} from "@nestjs/common";

import { GetUser } from "../../auth/decorators/get-user.decorator";
import { JwtAccessAuthGuard } from "../../auth/guards/jwt-access.guard";
import { PermissionsGuard } from "../../auth/guards/permissions.guard";
import { CancelOrderDto } from "../dto/cancel-order.dto";
import { ListQueueOrdersDto } from "../dto/list-queue-order.dto";
import { StaffOrderService } from "../services/staff-order.service";

@Controller("staff")
@UseGuards(JwtAccessAuthGuard, PermissionsGuard)
export class StaffOrderController {
    constructor(private readonly staffOrderService: StaffOrderService) {}

    @Get("pending")
    async getPendingOrder(@Body() query: ListQueueOrdersDto) {
        return await this.staffOrderService.getPendingOrder(query);
    }

    @Get("my")
    async getMyPrepareOrder(
        @GetUser("id") staffId: string,
        @Body() query: ListQueueOrdersDto,
    ) {
        return await this.staffOrderService.getMyPerparingOrder(staffId, query);
    }

    @Patch("order/:id/prepare")
    async prepareOrder(
        @Param("id") orderId: string,
        @GetUser("id") staffId: string,
    ) {
        return await this.staffOrderService.acceptPrepareOrder(
            staffId,
            orderId,
        );
    }

    @Patch("order/:id/completePrepare")
    async completePrepare(
        @Param("id") orderId: string,
        @GetUser("id") staffId: string,
    ) {
        return await this.staffOrderService.completedPerpare(staffId, orderId);
    }
    @Patch("order/:id/completedDelivery")
    async completedDelivery(
        @Param("id") orderId: string,
        @GetUser("id") staffId: string,
    ) {
        return await this.staffOrderService.completedDelivery(staffId, orderId);
    }

    @Delete("order/:id/cancel")
    async cancelOrderStaff(
        @Param("id") orderId: string,
        @GetUser("id") staffId: string,
        @Body() dto: CancelOrderDto,
    ) {
        return await this.staffOrderService.cancelByStaff(
            staffId,
            orderId,
            dto,
        );
    }

    // từ chối đơn
    // PATCH /staff/orders/:orderId/reject

    // lấy thông tin chi tiết của đơn
    // GET /staff/orders/:orderId

    // lấy những đơn đã có thể giao cho khách
    // GET /staff/orders/ready-for-delivery

    // xác nhận giao thất bại
    // PATCH /staff/orders/:orderId/delivery-failed
}
