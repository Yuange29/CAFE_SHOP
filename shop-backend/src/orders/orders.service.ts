import { DataSource } from "typeorm";

import {
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { uniqueViolationField } from "../common/utils/db.util";
import { CancelOrderDto } from "./dto/cancel-order.dto";
import { CreateOrderDto } from "./dto/create-orders.dto";
import { Order } from "./entities/order.entity";
import { OrderStatus } from "./enum/orders.enum";
import { OrderCheckoutHelper } from "./orders.helper";

const MAX_CODE_RETRIES = 3;

@Injectable()
export class OrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly checkoutHelper: OrderCheckoutHelper,
    ) {}

    // tạo order
    async createOrder(userId: string, dto: CreateOrderDto) {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.dataSource.transaction((manager) =>
                    this.checkoutHelper.placeOrder(manager, userId, dto),
                );
            } catch (error) {
                // trùng orderCode (rất hiếm): cả transaction đã rollback, thử lại với mã mới
                const field = uniqueViolationField(error)?.replace(/"/g, "");
                if (field === "orderCode" && attempt < MAX_CODE_RETRIES)
                    continue;
                throw error;
            }
        }
    }

    async cancelByStaff(staffId: string, orderId: string, dto: CancelOrderDto) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await this.checkoutHelper.lockOrder(manager, {
                id: orderId,
            });

            return await this.checkoutHelper.applyCancellation(
                manager,
                order,
                staffId,
                dto.reason,
            );
        });
    }

    /**
     * hủy đơn trả hàng bởi chính người đặt
     */
    async cancelOrderByCustomer(
        userId: string,
        orderId: string,
        dto: CancelOrderDto,
    ) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await this.checkoutHelper.lockOrder(manager, {
                id: orderId,
                userId: userId,
            });

            if (order.orderStatus !== OrderStatus.PENDING)
                throw new ConflictException(
                    "Only pending orders can be cancelled by customer",
                );

            return await this.checkoutHelper.applyCancellation(
                manager,
                order,
                userId,
                dto.reason,
            );
        });
    }

    // lấy thông chi tiết cho một order của bản thân (customer)
    /**
     * get this order infomation
     * ### role - customer
     * @param userId
     * @param orderCode
     * @returns order infomation
     */
    async getOrderDetail(userId: string, orderCode: string) {
        return await this.dataSource.transaction(async (manage) => {
            const orderDetail = await manage.findOneOrFail(Order, {
                where: { orderCode: orderCode, userId: userId },
                select: { items: true },
                relations: { items: true },
                order: { items: { productNameSnapshot: "ASC" } },
            });

            return orderDetail;
        });
    }

    /**
     * logic: đơn hàng trong trạng thái: pendding, unpaid
     * chưa có userID soạn
     */
    async acceptPrepareOrder(
        prepareUserId: string,
        orderCode: string,
        ownerId: string,
    ) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOneOrFail(Order, {
                where: { orderCode: orderCode, userId: ownerId },
                relations: { items: true },
                order: { items: { variantNameSnapshot: "asc" } },
                lock: { mode: "pessimistic_write" },
            });

            if (!order) throw new NotFoundException("Order not found");

            if (order.prepareConfirmedBy !== undefined)
                throw new ConflictException("this order already have prepared");

            order.prepareConfirmedBy = prepareUserId;

            order.orderStatus = OrderStatus.PREPARING;

            await manager.save(Order, order);

            return order;
        });
    }

    /**
     * get pending order or only who accept this order
     */
    async getPendingOrderOrPrepare(prepareId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const orders = await manager.findAndCount(Order, {
                // order ->
                where: [
                    {
                        prepareConfirmedBy: prepareId,
                        orderStatus: OrderStatus.PENDING,
                    },
                ],
                relations: { items: true },
                order: { createDate: "ASC" },
            });
            if (!orders) throw new NotFoundException("Ordernot found");

            return orders;
        });
    }
}
