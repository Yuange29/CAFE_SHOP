import { DataSource } from "typeorm";

import {
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { uniqueViolationField } from "../common/utils/db.util";
import { CancelOrderDto } from "./dto/cancel-order.dto";
import { CreateOrderDto } from "./dto/create-orders.dto";
import { ListQueueOrdersDto } from "./dto/list-queue-order.dto";
import { OrderItem } from "./entities/order-item.entity";
import { OrderStatusHistory } from "./entities/order-status-history.entity";
import { Order } from "./entities/order.entity";
import { OrderStatus, PaymentStatus, QueueSort } from "./enum/orders.enum";
import { OrderCheckoutHelper } from "./orders.helper";
import { assertTransition } from "./utils/order-status.util";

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
     * cancel customer order by this customer
     @return false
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

    /**
     * get pending order or only who accept this order
     */
    async getPendingOrder(query: ListQueueOrdersDto) {
        return await this.listOrder(
            { orderStatus: OrderStatus.PENDING },
            query,
        );
    }

    async getMyPerparingOrder(staffId: string, query: ListQueueOrdersDto) {
        return await this.listOrder(
            { orderStatus: OrderStatus.PREPARING, prepareConfirmedBy: staffId },
            query,
        );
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

    async completedDelivery(staffId: string, orderId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOne(Order, {
                where: {
                    id: orderId,
                },
                lock: { mode: "pessimistic_write" },
            });
            if (!order) throw new NotFoundException("Order not found");

            assertTransition(order.orderStatus, OrderStatus.COMPLETED);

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
                orderStatus: OrderStatus.COMPLETED,
                completedAt: now,
                ...payment,
            });

            await manager.insert(OrderStatusHistory, {
                orderId: orderId,
                fromStatus: order.orderStatus,
                toStatus: OrderStatus.COMPLETED,
                changedBy: staffId,
            });

            return manager.findOneOrFail(Order, { where: { id: order.id } });
        });
    }

    // sub-method: create list response of query order
    private async listOrder(
        where: {
            orderStatus: OrderStatus;
            prepareConfirmedBy?: string;
        },
        { page, limit, sort }: ListQueueOrdersDto,
    ) {
        const [orders, total] = await this.dataSource
            .getRepository(Order)
            .findAndCount({
                where,
                select: {
                    id: true,
                    orderCode: true,
                    createDate: true,
                    total: true,
                    paymentMethod: true,
                    shippingRecipientName: true,
                    shippingProvince: true,
                    customerNote: true,
                },
                order: {
                    createDate: sort === QueueSort.NEWEST ? "DESC" : "ASC",
                    id: "asc",
                },
                skip: (page - 1) * limit,
                take: limit,
            });

        const ids = orders.map((o) => o.id);
        const sums = ids.length
            ? await this.dataSource
                  .getRepository(OrderItem)
                  .createQueryBuilder("i")
                  .select("i.orderId", "orderId")
                  .addSelect("COUNT(*)", "lines")
                  .addSelect("SUM(i.quantity", "quantity")
                  .where("i.orderId IN(:...ids)", { ids })
                  .groupBy("i.orderId")
                  .getRawMany<{
                      orderIdL: string;
                      lines: string;
                      quantity: string;
                  }>()
            : [];

        const sumById = new Map(sums.map((s) => [s.orderIdL, s]));

        const items = orders.map((o) => ({
            ...o,
            itemLines: Number(sumById.get(o.id)?.lines ?? 0),
            totalQuantity: Number(sumById.get(o.id)?.quantity),
        }));

        return {
            ...items,
            meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
        };
    }
}
