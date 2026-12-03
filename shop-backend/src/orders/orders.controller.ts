import { Body, Controller, Post, UseGuards } from "@nestjs/common";

import { GetUser } from "../auth/decorators/get-user.decorator";
import { Permission } from "../auth/decorators/permission.decorator";
import { JwtAccessAuthGuard } from "../auth/guards/jwt-access.guard";
import { PermissionsGuard } from "../auth/guards/permissions.guard";
import { PermissionAction } from "../common/enums/permission.enum";
import { CreateOrderDto } from "./dto/create-orders.dto";
import { OrderStatus } from "./enum/orders.enum";
import { OrdersService } from "./orders.service";

@Controller("orders")
@UseGuards(JwtAccessAuthGuard, PermissionsGuard)
export class OrdersController {
    constructor(private readonly orderService: OrdersService) {}

    /**
     * create new order
     * @param userId userId: user who order
     * @param dto : user infomation
     * @returns : order{...}
     */
    @Permission(PermissionAction.CREATE_ORDER)
    @Post()
    async createNewOrder(
        @GetUser("id") userId: string,
        @Body() dto: CreateOrderDto,
    ) {
        return await this.orderService.createOrder(userId, dto);
    }
    // GET /orders	GET_ORDER	Đơn của chính mình, phân trang
    // GET /orders/:id	GET_ORDER	Kèm items và lịch sử trạng thái, kiểm tra đơn thuộc về mình
    // PATCH /orders/:id/cancel	CREATE_ORDER	Chỉ khi đơn còn pending

    // GET /admin/orders	MANAGE_ORDER	Lọc theo trạng thái, mã đơn, ngày
    // GET /admin/orders/:id	MANAGE_ORDER	Đầy đủ thông tin giao hàng
    // PATCH /admin/orders/:id/status	MANAGE_ORDER	Duyệt, từ chối, chuẩn bị, giao, hoàn tất
    // PATCH /admin/orders/:id/payment	MANAGE_ORDER	Xác nhận đã thanh toán (chuyển khoản)
}
