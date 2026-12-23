import { EntityManager, QueryDeepPartialEntity } from "typeorm";

import {
    BadRequestException,
    ConflictException,
    NotFoundException,
} from "@nestjs/common";

import { OrderStatusHistory } from "../entities/order-status-history.entity";
import { Order } from "../entities/order.entity";
import { OrderStatus } from "../enum/orders.enum";

/**
 * MỘT bảng chuyển trạng thái duy nhất. Mọi thay đổi trạng thái đơn
 * (duyệt, từ chối, hủy, giao...) phải đi qua assertTransition.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
    [OrderStatus.PENDING]: [
        OrderStatus.PREPARING,
        OrderStatus.REJECTED,
        OrderStatus.CANCELLED,
    ],
    [OrderStatus.PREPARING]: [
        OrderStatus.READY_FOR_DELIVERY,
        OrderStatus.CANCELLED,
    ],
    [OrderStatus.READY_FOR_DELIVERY]: [
        OrderStatus.DELIVERED,
        OrderStatus.REJECTED,
    ],
    [OrderStatus.DELIVERED]: [OrderStatus.COMPLETED, OrderStatus.REJECTED],
    // trạng thái cuối: không đi tiếp được
    [OrderStatus.COMPLETED]: [],
    [OrderStatus.REJECTED]: [],
    [OrderStatus.CANCELLED]: [],
};
export function assertTransition(from: OrderStatus, to: OrderStatus): void {
    if (!ORDER_TRANSITIONS[from].includes(to))
        throw new ConflictException(
            `Cannot change order from ${from} to ${to}`,
        );
}

// reject order config
const REASON_REQUIRED = new Set<OrderStatus>([
    OrderStatus.REJECTED,
    OrderStatus.CANCELLED,
]);

export interface ChangeStatusOptions {
    reason?: string;
    allowedFrom?: OrderStatus[];
    extra?: QueryDeepPartialEntity<Order>;
}

export async function changeStatus(
    manager: EntityManager,
    orderId: string,
    to: OrderStatus,
    actorId: string,
    options: ChangeStatusOptions = {},
): Promise<Order> {
    // Helper tự khóa: nơi gọi không thể quên, và không tin object `order` cũ truyền vào
    const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
    });
    if (!order) throw new NotFoundException("Order not found");

    assertTransition(order.orderStatus, to);

    if (options.allowedFrom && !options.allowedFrom.includes(order.orderStatus))
        throw new ConflictException(
            `This action is not allowed for an order in status ${order.orderStatus}`,
        );

    const reason = options.reason?.trim();
    if (REASON_REQUIRED.has(to) && !reason)
        throw new BadRequestException(
            `A reason is required to change status to ${to}`,
        );

    await manager.update(Order, order.id, {
        orderStatus: to,
        ...options.extra,
    });

    await manager.insert(OrderStatusHistory, {
        orderId: order.id,
        fromStatus: order.orderStatus,
        toStatus: to,
        changedBy: actorId,
        reason: reason ?? null,
    });

    return order;
}
