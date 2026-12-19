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
import { buildLines } from "../utils/create-orders.utils";
import { assertTransition } from "../utils/order-status.util";

const MAX_CODE_RETRIES = 3;

@Injectable()
export class CustomerOrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly cartService: CartService,
        private readonly checkoutHelper: OrderCheckoutHelper,
    ) {}

    // tạo order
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
            const order = await manager.findOneOrFail(Order, {
                where: { id: orderId, userId },
                select: { id: true },
            });

            if (!order) throw new NotFoundException("Order not found");

            const orderItems = await manager.find(OrderItem, {
                where: { orderId },
                order: { variantId: "ASC" },
            });

            const cart = await this.cartService.lockCart(manager, userId);
            const cartItems = await manager.find(CartItem, {
                where: { cartId: cart.id },
            });
            const inCart = new Map(cartItems.map((c) => [c.variantId, c]));

            const sellable = await manager.find(ProductVariant, {
                where: {
                    id: In(orderItems.map((i) => i.variantId)),
                    isActive: true,
                    product: { status: ProductStatus.ACTIVE },
                },
                select: { id: true, stockQuantity: true },
            });

            const stockOf = new Map(
                sellable.map((s) => [s.id, s.stockQuantity]),
            );

            let lineCount = sellable.length;
            const toInsert: {
                cartId: string;
                variantId: string;
                quantity: number;
            }[] = [];

            const report: ReorderLine[] = [];

            for (const oi of orderItems) {
                const existing = inCart.get(oi.variantId);
                const line = (
                    result: ReorderResult,
                    quantityInCart: number,
                ): ReorderLine => ({
                    variantId: oi.variantId,
                    productName: oi.productNameSnapshot,
                    variantName: oi.variantNameSnapshot,
                    requested: oi.quantity,
                    quantityInCart,
                    result,
                });

                const stock = stockOf.get(oi.variantId);
                if (stock == undefined) {
                    report.push(line("unavailable", existing?.quantity ?? 0));
                    continue;
                }

                if (stock == 0) {
                    report.push(line("out_of_stock", existing?.quantity ?? 0));
                    continue;
                }

                const wanted = Math.min(oi.quantity, MAX_QTY_PER_ITEM, stock);
                const finalQty = Math.max(existing?.quantity ?? 0, wanted);
                const result: ReorderResult =
                    wanted < oi.quantity
                        ? "reduced"
                        : existing && finalQty === existing?.quantity
                          ? "unchanged"
                          : "added";
                if (existing) {
                    if (finalQty > existing.quantity)
                        await manager.update(CartItem, existing.id, {
                            quantity: finalQty,
                        });
                } else if (lineCount >= MAX_DISTINCT_ITEMS) {
                    report.push(line("cart_full", 0));
                    continue;
                } else {
                    toInsert.push({
                        cartId: cart.id,
                        variantId: oi.variantId,
                        quantity: finalQty,
                    });
                    lineCount++;
                }
                report.push(line(result, finalQty));
            }

            if (toInsert.length > 0) await manager.insert(CartItem, toInsert);

            if (!report.some((l) => USABLE.includes(l.result)))
                throw new ConflictException({
                    message: "None of the items in this order can be reordered",
                    items: report,
                });

            return {
                report,
                cart: await this.cartService.buildCartView(manager, cart.id),
            };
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

        return {
            id: order.id,
            orderCode: order.orderCode,
            orderStatus: order.orderStatus,
            paymentMethod: order.paymentMethod,
            paymentStatus: order.paymentStatus,
            subtotal: order.subtotal,
            discount: order.discount,
            shippingFee: order.shippingFee,
            total: order.total,
            shipping: {
                recipientName: order.shippingRecipientName,
                recipientPhone: order.shippingRecipientPhone,
                addressLine: order.shippingAddressLine,
                ward: order.shippingWard,
                province: order.shippingProvince,
            },
            customerNote: order.customerNote,
            createDate: order.createDate,
            items: order.items.map((i) => ({
                variantId: i.variantId,
                productName: i.productNameSnapshot,
                variantName: i.variantNameSnapshot,
                unitPrice: i.unitPrice,
                quantity: i.quantity,
                lineTotal: i.unitPrice * i.quantity,
            })),
            history: order.statusHistory.map((h) => ({
                toStatus: h.toStatus,
                reason: h.reason,
                createDate: h.createDate,
            })),
        };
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
