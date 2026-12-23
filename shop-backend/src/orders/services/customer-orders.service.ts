import { map } from "rxjs/operators";
import {
    And,
    DataSource,
    FindOptionsWhere,
    In,
    LessThan,
    MoreThanOrEqual,
} from "typeorm";

import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import {
    CartService,
    MAX_DISTINCT_ITEMS,
    MAX_QTY_PER_ITEM,
} from "../../cart/cart.service";
import { CartItem } from "../../cart/entities/cart-item.entity";
import { ProductStatus } from "../../common/enums/product.enum";
import { uniqueViolationField } from "../../common/utils/db.util";
import { ProductVariant } from "../../product/enities/product-variant.entity";
import { CancelOrderDto } from "../dto/cancel-order.dto";
import { CreateOrderDto } from "../dto/create-orders.dto";
import { ListMyOrdersQueryDto } from "../dto/customer-query.dto";
import { OrderItem } from "../entities/order-item.entity";
import { OrderStatusHistory } from "../entities/order-status-history.entity";
import { Order } from "../entities/order.entity";
import {
    DateSort,
    OrderStatus,
    PaymentStatus,
    ReorderLine,
    ReorderResult,
    USABLE,
} from "../enum/orders.enum";
import { OrderCheckoutHelper } from "../helpers/orders.helper";
import { OrderQueryHelper } from "../helpers/query.helper";
import { assertTransition } from "../utils/order-status.util";

const MAX_CODE_RETRIES = 3;

@Injectable()
export class CustomerOrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly cartService: CartService,
        private readonly checkoutHelper: OrderCheckoutHelper,
        private readonly queryHelper: OrderQueryHelper,
    ) {}

    /**
     * place order: create order in database
     * @param userId: customer who order this order
     * @param dto: infromation about this order delivery
     * @returns Order and order detail
     */
    async createOrder(userId: string, dto: CreateOrderDto) {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.dataSource.transaction((manager) =>
                    this.checkoutHelper.placeOrder(manager, userId, dto),
                );
            } catch (error) {
                const field = uniqueViolationField(error)?.replace(/"/g, "");
                if (field === "orderCode" && attempt < MAX_CODE_RETRIES)
                    continue;
                throw error;
            }
        }
    }

    // reOrder order by this order id (create cart -> new order)
    async reorderOrder(orderId: string, userId: string) {
        return await this.dataSource.transaction(async (manager) => {
            return await this.checkoutHelper.reorderOrder(
                manager,
                orderId,
                userId,
            );
        });
    }

    /**
     * get all order style list and filter by dto
     * @param userId customerId
     * @param query condition for filter
     * @returns order[] [meta]
     */
    async listMyOrders(userId: string, query: ListMyOrdersQueryDto) {
        const { page, limit, orderStatus, fromDate, toDate, sort } = query;
        if (fromDate && toDate && fromDate >= toDate)
            throw new BadRequestException("fromDate must be before toDate");

        const createDate =
            fromDate && toDate
                ? And(MoreThanOrEqual(fromDate), LessThan(toDate))
                : fromDate
                  ? MoreThanOrEqual(fromDate)
                  : toDate
                    ? LessThan(toDate)
                    : undefined;

        const where: FindOptionsWhere<Order> = {
            userId,
            ...(orderStatus && { orderStatus }),
            ...(createDate && { createDate }),
        };

        const [orders, total] = await this.dataSource
            .getRepository(Order)
            .findAndCount({
                where,
                select: {
                    id: true,
                    orderCode: true,
                    orderStatus: true,
                    paymentStatus: true,
                    total: true,
                    createDate: true,
                },
                order: {
                    createDate: sort === DateSort.OLDEST ? "ASC" : "DESC",
                    id: "ASC",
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
                  .addSelect("SUM(i.quantity)", "quantity")
                  .where("i.orderId IN (:...ids)", { ids })
                  .groupBy("i.orderId")
                  .getRawMany<{
                      orderId: string;
                      lines: string;
                      quantity: string;
                  }>()
            : [];
        const sumById = new Map(sums.map((s) => [s.orderId, s]));

        return {
            items: orders.map((o) => ({
                ...o,
                itemLines: Number(sumById.get(o.id)?.lines ?? 0),
                totalQuantity: Number(sumById.get(o.id)?.quantity ?? 0),
            })),
            meta: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    }

    /**
     * get order detail
     * @param userId customerId identity order
     * @param orderId orderid
     * @returns order detail: order + orderItem + order status....
     */
    async getMyOrder(userId: string, orderId: string) {
        const order = await this.dataSource.getRepository(Order).findOne({
            where: { id: orderId, userId },
            relations: { items: true, statusHistory: true },
            order: { statusHistory: { createDate: "ASC" } },
        });
        if (!order) throw new NotFoundException("Order not found");

        return this.queryHelper.buildOrderResult(order);
    }

    /**
     * get this order infomation detail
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

    // xác nhận là đã nhận được hàng
    async confirmDeliveried(userId: string, orderId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const order = await manager.findOne(Order, {
                where: { id: orderId, userId },
                lock: { mode: "pessimistic_write" },
            });
            if (!order) throw new NotFoundException(`Order not found`);

            assertTransition(order.orderStatus, OrderStatus.COMPLETED);

            if (order.paymentStatus !== PaymentStatus.PAID)
                throw new ConflictException(
                    "Payment of this order has not been confirmed yet",
                );

            const now = new Date();

            await manager.update(Order, orderId, {
                orderStatus: OrderStatus.COMPLETED,
                completedAt: now,
            });

            await manager.insert(OrderStatusHistory, {
                orderId: orderId,
                fromStatus: order.orderStatus,
                toStatus: OrderStatus.COMPLETED,
                changedBy: userId,
            });

            return {
                id: order.id,
                orderCode: order.orderCode,
                orderStatus: OrderStatus.COMPLETED,
                completedAt: now,
            };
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
}
