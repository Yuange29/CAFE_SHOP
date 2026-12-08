import { ConflictException } from "@nestjs/common";

import { OrderStatus } from "../enum/orders.enum";

/**
 * MỘT bảng chuyển trạng thái duy nhất. Mọi thay đổi trạng thái đơn
 * (duyệt, từ chối, hủy, giao...) phải đi qua assertTransition.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
    [OrderStatus.PENDING]: [
        OrderStatus.CONFIRMED,
        OrderStatus.REJECTED,
        OrderStatus.CANCELLED,
    ],
    [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
    [OrderStatus.PREPARING]: [
        OrderStatus.READY_FOR_DELIVERY,
        OrderStatus.CANCELLED,
    ],
    [OrderStatus.READY_FOR_DELIVERY]: [
        OrderStatus.COMPLETED,
        OrderStatus.CANCELLED,
    ],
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
