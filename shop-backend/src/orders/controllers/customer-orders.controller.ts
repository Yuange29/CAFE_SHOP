import { get } from "http";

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
import { Permission } from "../../auth/decorators/permission.decorator";
import { JwtAccessAuthGuard } from "../../auth/guards/jwt-access.guard";
import { PermissionsGuard } from "../../auth/guards/permissions.guard";
import { PermissionAction } from "../../common/enums/permission.enum";
import { CancelOrderDto } from "../dto/cancel-order.dto";
import { CreateOrderDto } from "../dto/create-orders.dto";
import { ListMyOrdersQueryDto } from "../dto/customer-query.dto";
import { CustomerOrdersService } from "../services/customer-orders.service";

@Controller("orders")
@UseGuards(JwtAccessAuthGuard, PermissionsGuard)
export class CustomerOrdersController {
    constructor(private readonly customerService: CustomerOrdersService) {}

    // ---------------------------Customer-------------------------------
    @Get()
    async getOrderList(
        @GetUser("id") userId: string,
        @Body() query: ListMyOrdersQueryDto,
    ) {
        return await this.customerService.listMyOrders(userId, query);
    }

    @Get(":id")
    async getOrderDetail(
        @GetUser("id") userId: string,
        @Param("id") orderId: string,
    ) {
        return await this.customerService.getMyOrder(userId, orderId);
    }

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
        return await this.customerService.createOrder(userId, dto);
    }

    // GET /orders	GET_ORDER	Đơn của chính mình, phân trang
    // GET /orders/:id	GET_ORDER	Kèm items và lịch sử trạng thái, kiểm tra đơn thuộc về mình
    // PATCH /orders/:id/cancel	CREATE_ORDER	Chỉ khi đơn còn pending

    @Permission(PermissionAction.CANCEL_ORDER)
    @Delete(":id/customer/cancel")
    async cancelPendingOrderByCustomer(
        @GetUser("id") userId: string,
        @Param("id") id: string,
        @Body() dto: CancelOrderDto,
    ) {
        return await this.customerService.cancelOrderByCustomer(
            userId,
            id,
            dto,
        );
    }
}
