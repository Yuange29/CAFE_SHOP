import { permission } from "process";

import {
    Body,
    Controller,
    Get,
    Param,
    Patch,
    Post,
    UseGuards,
} from "@nestjs/common";

import { GetUser } from "../auth/decorators/get-user.decorator";
import { Permission } from "../auth/decorators/permission.decorator";
import { JwtAccessAuthGuard } from "../auth/guards/jwt-access.guard";
import { PermissionsGuard } from "../auth/guards/permissions.guard";
import { PermissionAction } from "../common/enums/permission.enum";
import { CancelOrderDto } from "./dto/cancel-order.dto";
import { CreateOrderDto } from "./dto/create-orders.dto";
import { ListQueueOrdersDto } from "./dto/list-queue-order.dto";
import { OrderStatus } from "./enum/orders.enum";
import { OrdersService } from "./orders.service";

@Controller("orders")
@UseGuards(JwtAccessAuthGuard, PermissionsGuard)
export class OrdersController {
    constructor(private readonly orderService: OrdersService) {}

    // ---------------------------Customer-------------------------------
    /**
     * place this order: Status: NULL --> Pending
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

    @Permission(PermissionAction.CANCEL_ORDER)
    @Patch(":id/customer/cancel")
    async cancelPendingOrderByCustomer(
        @GetUser("id") userId: string,
        @Param("id") id: string,
        @Body() dto: CancelOrderDto,
    ) {
        return await this.orderService.cancelOrderByCustomer(userId, id, dto);
    }

    //--------------------------------STAFF-----------------------------

    /**
     * staff who accept this order will change this order status to PREPARE.
     * Only who accept and admin can be access this order
     * @param staffId staff who prepare this order
     * @param orderId order identity
     * @returns this order detail
     */
    @Patch(":id/prepare")
    async acceptOrderByStaff(
        @GetUser("id") staffId: string,
        @Param("id") orderId: string,
    ) {
        return await this.orderService.acceptPrepareOrder(staffId, orderId);
    }

    /**
     * cancel this order by staff
     * @param staffId identity staff who cancel this order
     * @param id order id
     * @param dto cancel
     * @returns
     */
    @Permission(PermissionAction.CANCEL_ORDER)
    @Patch(":id/staff/cancel")
    async cancelOrderByStaff(
        @GetUser("id") staffId: string,
        @Param("id") id: string,
        @Body() dto: CancelOrderDto,
    ) {
        return await this.orderService.cancelByStaff(staffId, id, dto);
    }

    /**
     * get pending order page to page
     * default sort i
     * @param query : {page, limit, sort?}
     * @returns order detail and order items
     */
    @Permission(PermissionAction.ORDER_VIEW)
    @Get("/pending")
    async getPendingOrder(@Body() query: ListQueueOrdersDto) {
        return await this.orderService.getPendingOrder(query);
    }

    /**
     * get order which this staff accept
     * @param query {page, limit, sort?}
     * @returns this order detai
     */
    @Permission(PermissionAction.ORDER_VIEW)
    @Get("/my")
    async getMyPerpareOrder(
        @GetUser("id") staffId: string,
        @Body() query: ListQueueOrdersDto,
    ) {
        return await this.orderService.getMyPerparingOrder(staffId, query);
    }

    @Permission(PermissionAction.ORDER_PREPARE)
    @Patch(":id/completedPrepare")
    async completedPrepareOrder(
        @GetUser("id") staffId: string,
        @Param("id") id: string,
    ) {
        return await this.orderService.completedPerpare(staffId, id);
    }

    @Permission(PermissionAction.ORDER_COMPLETED)
    @Patch(":id/completed")
    async completedOrder(
        @GetUser("id") staffId: string,
        @Param("id") id: string,
    ) {
        return await this.orderService.completedDelivery(staffId, id);
    }
    //--------------------------ADMIN+MANAGER----------------------------------
    // GET /admin/orders	MANAGE_ORDER	Lọc theo trạng thái, mã đơn, ngày
    // GET /admin/orders/:id	MANAGE_ORDER	Đầy đủ thông tin giao hàng
    // PATCH /admin/orders/:id/status	MANAGE_ORDER	Duyệt, từ chối, chuẩn bị, giao, hoàn tất
    // PATCH /admin/orders/:id/payment	MANAGE_ORDER	Xác nhận đã thanh toán (chuyển khoản)
}
