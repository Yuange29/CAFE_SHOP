import { randomBytes } from "crypto";
import { EntityManager, In } from "typeorm";

import {
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import {
    CartService,
    MAX_DISTINCT_ITEMS,
    MAX_QTY_PER_ITEM,
} from "../../cart/cart.service";
import { CartItem } from "../../cart/entities/cart-item.entity";
import { Cart } from "../../cart/entities/cart.entity";
import { ProductStatus } from "../../common/enums/product.enum";
import { ProductVariant } from "../../product/enities/product-variant.entity";
import { Product } from "../../product/enities/product.entity";
import { StockMovement } from "../../stock/entities/stock-movement.entity";
import { StockMovementType } from "../../stock/stock.enum";
import { CreateOrderDto } from "../dto/create-orders.dto";
import { OrderItem } from "../entities/order-item.entity";
import { OrderStatusHistory } from "../entities/order-status-history.entity";
import { Order } from "../entities/order.entity";
import {
    OrderStatus,
    PaymentStatus,
    ReorderLine,
    ReorderPlan,
    ReorderResult,
    USABLE,
} from "../enum/orders.enum";
import {
    buildLines,
    calculateTotals,
    CheckoutLine,
    findLineProblems,
    generateOrderCode,
} from "../utils/create-orders.utils";
import { assertTransition } from "../utils/order-status.util";
import { StockHelper } from "./stock.helper";

@Injectable()
export class OrderCheckoutHelper {
    constructor(
        private readonly cartService: CartService,
        private readonly stockHelper: StockHelper,
    ) {}

    async placeOrder(
        manager: EntityManager,
        userId: string,
        dto: CreateOrderDto,
    ): Promise<Order> {
        const { cartId, cartItems } = await this.lockCartAndLoadItems(
            manager,
            userId,
        );
        const { variantById, productById } = await this.lockVariants(
            manager,
            cartItems,
        );

        const problems = findLineProblems(cartItems, variantById, productById);
        if (problems.length > 0)
            throw new ConflictException({
                message: "Some items cannot be ordered",
                items: problems,
            });

        const lines = buildLines(cartItems, variantById, productById);
        const order = await this.createOrderRecords(
            manager,
            userId,
            dto,
            lines,
        );
        await this.deductStock(manager, userId, order.id, lines);

        // xóa giỏ trong cùng transaction: bấm đặt hàng hai lần thì lần hai thấy giỏ rỗng
        await manager.delete(CartItem, { cartId });

        return manager.findOneOrFail(Order, {
            where: { id: order.id },
            relations: { items: true },
        });
    }

    /** Khóa giỏ (cùng khóa với add/update/remove) rồi đọc các dòng, sắp theo variantId */
    private async lockCartAndLoadItems(manager: EntityManager, userId: string) {
        const cart = await this.cartService.lockCart(manager, userId);
        const cartItems = await manager.find(CartItem, {
            where: { cartId: cart.id },
            order: { variantId: "ASC" },
        });
        if (cartItems.length === 0)
            throw new ConflictException("Cart is empty");
        return { cartId: cart.id, cartItems };
    }

    /**
     * Khóa variant THEO THỨ TỰ id tăng dần: hai đơn trùng variant sẽ xếp hàng
     * chứ không chờ nhau thành vòng (deadlock).
     */
    private async lockVariants(manager: EntityManager, cartItems: CartItem[]) {
        const variants = await manager.find(ProductVariant, {
            where: { id: In(cartItems.map((i) => i.variantId)) },
            order: { id: "ASC" },
            lock: { mode: "pessimistic_write" },
        });

        const products = await manager.find(Product, {
            where: { id: In([...new Set(variants.map((v) => v.productId))]) },
            select: { id: true, name: true, status: true },
        });

        return {
            variantById: new Map(variants.map((v) => [v.id, v])),
            productById: new Map(products.map((p) => [p.id, p])),
        };
    }

    /** Đơn + dòng đơn (snapshot) + dòng lịch sử đầu tiên (null -> pending) */
    private async createOrderRecords(
        manager: EntityManager,
        userId: string,
        dto: CreateOrderDto,
        lines: CheckoutLine[],
    ): Promise<Order> {
        const totals = calculateTotals(lines);

        const order = await manager.save(
            manager.create(Order, {
                orderCode: generateOrderCode(),
                userId,
                orderStatus: OrderStatus.PENDING,
                paymentMethod: dto.paymentMethod,
                paymentStatus: PaymentStatus.UNPAID,
                ...totals,
                shippingRecipientName: dto.shippingRecipientName,
                shippingRecipientPhone: dto.shippingRecipientPhone,
                shippingAddressLine: dto.shippingAddressLine,
                shippingWard: dto.shippingWard ?? null,
                shippingProvince: dto.shippingProvince,
                customerNote: dto.customerNote ?? null,
            }),
        );

        await manager.insert(
            OrderItem,
            lines.map(({ item, variant, product }) => ({
                orderId: order.id,
                variantId: variant.id,
                productNameSnapshot: product.name,
                variantNameSnapshot: variant.name,
                unitPrice: variant.price,
                quantity: item.quantity,
            })),
        );

        await manager.insert(OrderStatusHistory, {
            orderId: order.id,
            fromStatus: null,
            toStatus: OrderStatus.PENDING,
            changedBy: userId,
        });

        return order;
    }

    /** Trừ kho + ghi sổ kho (variant đang bị khóa nên số liệu không đổi giữa chừng) */
    private async deductStock(
        manager: EntityManager,
        userId: string,
        orderId: string,
        lines: CheckoutLine[],
    ) {
        for (const { item, variant } of lines) {
            await manager.update(ProductVariant, variant.id, {
                stockQuantity: variant.stockQuantity - item.quantity,
            });
        }

        await manager.insert(
            StockMovement,
            lines.map(({ item, variant }) => ({
                variantId: variant.id,
                orderId,
                type: StockMovementType.SALE,
                quantityChange: -item.quantity,
                quantityAfter: variant.stockQuantity - item.quantity,
                createdBy: userId,
            })),
        );
    }

    //---------------------HELPER FOR CANCEL---------------------------------

    async applyCancellation(
        manager: EntityManager,
        order: Order,
        actorId: string,
        reason: string,
    ) {
        // Kiểm tra trạng thái SAU KHI đã khóa dòng đơn: hai request hủy cùng lúc
        // thì request thứ hai thấy 'cancelled' và bị từ chối, không hoàn kho lần hai.
        assertTransition(order.orderStatus, OrderStatus.CANCELLED);

        if (order.paymentStatus === PaymentStatus.PAID)
            throw new ConflictException(
                "Order is already paid; it needs a refund process instead of a plain cancel",
            );

        await this.stockHelper.restockOrder(manager, order.id, actorId);

        await manager.update(Order, order.id, {
            orderStatus: OrderStatus.CANCELLED,
        });
        await manager.insert(OrderStatusHistory, {
            orderId: order.id,
            fromStatus: order.orderStatus,
            toStatus: OrderStatus.CANCELLED,
            changedBy: actorId,
            reason,
        });

        return manager.findOneOrFail(Order, { where: { id: order.id } });
    }

    async lockOrder(
        manager: EntityManager,
        where: { id: string; userId?: string },
    ): Promise<Order> {
        const order = await manager.findOne(Order, {
            where,
            lock: { mode: "pessimistic_write" },
        });
        if (!order) throw new NotFoundException("Order not found");
        return order;
    }

    //-------------------HELPER FOR REORDER-----------------------------------

    async reorderOrder(
        manager: EntityManager,
        orderId: string,
        userId: string,
    ) {
        const orderItems = await this.loadOrderItemsForReorder(
            manager,
            orderId,
            userId,
        );

        const { cart, cartItems } = await this.lockCartAndLoadItemsForReorder(
            manager,
            userId,
        );

        const stockByVariantId = await this.loadReorderStock(
            manager,
            orderItems,
        );

        const plan = this.buildReorderPlan(
            cart.id,
            orderItems,
            cartItems,
            stockByVariantId,
        );

        this.assertReorderHasUsableItems(plan.report);

        await this.persistReorderPlan(manager, plan);

        return {
            report: plan.report,
            cart: await this.cartService.buildCartView(manager, cart.id),
        };
    }

    private async loadOrderItemsForReorder(
        manager: EntityManager,
        orderId: string,
        userId: string,
    ): Promise<OrderItem[]> {
        const order = await manager.findOne(Order, {
            where: {
                id: orderId,
                userId,
            },
            select: {
                id: true,
            },
        });

        if (!order) throw new NotFoundException("Order not found");

        return manager.find(OrderItem, {
            where: { orderId: order.id },
            order: { variantId: "ASC" },
        });
    }

    private async lockCartAndLoadItemsForReorder(
        manager: EntityManager,
        userId: string,
    ) {
        const cart = await this.cartService.lockCart(manager, userId);

        const cartItems = await manager.find(CartItem, {
            where: { cartId: cart.id },
            order: { variantId: "ASC" },
        });

        return { cart, cartItems };
    }

    private async loadReorderStock(
        manager: EntityManager,
        orderItems: OrderItem[],
    ): Promise<Map<string, number>> {
        const variantIds = [
            ...new Set(orderItems.map((item) => item.variantId)),
        ];

        if (variantIds.length === 0) return new Map();

        const variants = await manager.find(ProductVariant, {
            where: {
                id: In(variantIds),
                isActive: true,
                product: {
                    status: ProductStatus.ACTIVE,
                },
            },
            select: {
                id: true,
                stockQuantity: true,
            },
        });

        return new Map(
            variants.map((variant) => [variant.id, variant.stockQuantity]),
        );
    }

    private buildReorderPlan(
        cartId: string,
        orderItems: OrderItem[],
        cartItems: CartItem[],
        stockByVariantId: Map<string, number>,
    ): ReorderPlan {
        const inCart = new Map(cartItems.map((item) => [item.variantId, item]));

        let lineCount = cartItems.length;

        const report: ReorderLine[] = [];
        const toUpdate: ReorderPlan["toUpdate"] = [];
        const toInsert: ReorderPlan["toInsert"] = [];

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

            const stock = stockByVariantId.get(oi.variantId);

            // Variant không còn khả dụng
            if (stock === undefined) {
                report.push(line("unavailable", existing?.quantity ?? 0));
                continue;
            }

            // Hết hàng
            if (stock === 0) {
                report.push(line("out_of_stock", existing?.quantity ?? 0));
                continue;
            }

            // Tính số lượng có thể reorder
            const wanted = Math.min(oi.quantity, MAX_QTY_PER_ITEM, stock);

            // Không giảm số lượng đang có trong Cart
            const finalQty = Math.max(existing?.quantity ?? 0, wanted);

            const result: ReorderResult =
                wanted < oi.quantity
                    ? "reduced"
                    : existing && finalQty === existing.quantity
                      ? "unchanged"
                      : "added";

            if (existing) {
                // Chỉ update khi số lượng mới lớn hơn số lượng hiện tại
                if (finalQty > existing.quantity) {
                    toUpdate.push({
                        id: existing.id,
                        quantity: finalQty,
                    });
                }
            } else {
                // Kiểm tra giới hạn số dòng trong Cart
                if (lineCount >= MAX_DISTINCT_ITEMS) {
                    report.push(line("cart_full", 0));
                    continue;
                }

                toInsert.push({
                    cartId,
                    variantId: oi.variantId,
                    quantity: finalQty,
                });

                lineCount++;
            }

            report.push(line(result, finalQty));
        }

        return {
            report,
            toUpdate,
            toInsert,
        };
    }

    private async persistReorderPlan(
        manager: EntityManager,
        plan: ReorderPlan,
    ) {
        for (const item of plan.toUpdate) {
            await manager.update(CartItem, item.id, {
                quantity: item.quantity,
            });
        }

        if (plan.toInsert.length > 0) {
            await manager.insert(CartItem, plan.toInsert);
        }
    }

    private assertReorderHasUsableItems(report: ReorderLine[]) {
        if (!report.some((item) => USABLE.includes(item.result))) {
            throw new ConflictException({
                message: "None of the items in this order can be reordered",
                items: report,
            });
        }
    }
}
