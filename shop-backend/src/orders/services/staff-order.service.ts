import { DataSource } from "typeorm";

import {
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { CancelOrderDto } from "../dto/cancel-order.dto";
import { ListQueueOrdersDto } from "../dto/list-queue-order.dto";
import { OrderStatusHistory } from "../entities/order-status-history.entity";
import { Order } from "../entities/order.entity";
import { OrderStatus, PaymentStatus } from "../enum/orders.enum";
import { OrderCheckoutHelper } from "../helpers/orders.helper";
import { OrderQueryHelper } from "../helpers/query.helper";
import { assertTransition } from "../utils/order-status.util";

@Injectable()
export class StaffOrderService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly checkoutHelper: OrderCheckoutHelper,
        private readonly orderQueryHelper: OrderQueryHelper,
    ) {}

    /**
     * get pending order or only who accept this order
     */
    async getPendingOrder(query: ListQueueOrdersDto) {
        return await this.dataSource.transaction(
            async (manager) =>
                await this.orderQueryHelper.staffListOrder(
                    manager,
                    { orderStatus: OrderStatus.PENDING },
                    query,
                ),
        );
    }

    async getMyPerparingOrder(staffId: string, query: ListQueueOrdersDto) {
        return await this.dataSource.transaction(
            async (manager) =>
                await this.orderQueryHelper.staffListOrder(
                    manager,
                    {
                        orderStatus: OrderStatus.PREPARING,
                        prepareConfirmedBy: staffId,
                    },
                    query,
                ),
        );
    }

    /**
     * staff take this order: only staff can see what order have
     * @Condition: order status is pending && order don't have any staff perpare
     * @param staffId : staff identity
     * @param orderId : order identity
     * @returns order detail: order + it's own item
     */
    async acceptPrepareOrder(staffId: string, orderId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOneOrFail(Order, {
                where: { id: orderId },
                lock: { mode: "pessimistic_write" },
            });

            if (!order) throw new NotFoundException("Order not found");

            assertTransition(order.orderStatus, OrderStatus.PREPARING);

            await manager.update(Order, order.id, {
                orderStatus: OrderStatus.PREPARING,
                prepareConfirmedBy: staffId,
            });

            await manager.insert(OrderStatusHistory, {
                orderId: order.id,
                fromStatus: order.orderStatus,
                toStatus: OrderStatus.PREPARING,
                changedBy: staffId,
            });

            return manager.findOneOrFail(Order, { where: { id: order.id } });
        });
    }

    // 2 api: xác nhận soạn xong và xác nhận giao thành công
    async completedPerpare(staffId: string, orderId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOne(Order, {
                where: {
                    id: orderId,
                },
                lock: { mode: "pessimistic_write" },
            });
            if (!order) throw new NotFoundException("Order not found");

            assertTransition(order.orderStatus, OrderStatus.READY_FOR_DELIVERY);

            if (order.prepareConfirmedBy !== staffId)
                throw new ForbiddenException(
                    "Only the staff who accepted this order can mark it as prepared",
                );

            await manager.update(Order, orderId, {
                orderStatus: OrderStatus.READY_FOR_DELIVERY,
            });

            await manager.insert(OrderStatusHistory, {
                orderId: orderId,
                fromStatus: order.orderStatus,
                toStatus: OrderStatus.READY_FOR_DELIVERY,
                changedBy: staffId,
            });

            return await manager.findOne(Order, { where: { id: orderId } });
        });
    }

    // chuyển order status từ ready for delivery thành deliveried
    async completedDelivery(staffId: string, orderId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOne(Order, {
                where: {
                    id: orderId,
                },
                lock: { mode: "pessimistic_write" },
            });
            if (!order) throw new NotFoundException("Order not found");

            assertTransition(order.orderStatus, OrderStatus.DELIVERED);

            const now = new Date();
            const payment =
                order.paymentStatus === PaymentStatus.PAID
                    ? {}
                    : {
                          paymentStatus: PaymentStatus.PAID,
                          paymentConfirmedBy: staffId,
                          paymentConfirmedAt: now,
                      };

            await manager.update(Order, orderId, {
                orderStatus: OrderStatus.DELIVERED,
                completedAt: now,
                ...payment,
            });

            await manager.insert(OrderStatusHistory, {
                orderId: orderId,
                fromStatus: order.orderStatus,
                toStatus: OrderStatus.DELIVERED,
                changedBy: staffId,
            });

            return manager.findOneOrFail(Order, { where: { id: order.id } });
        });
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
}
