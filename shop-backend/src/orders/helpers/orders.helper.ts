import { randomBytes } from "crypto";
import { EntityManager, In } from "typeorm";

import {
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { CartService } from "../../cart/cart.service";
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
import { OrderStatus, PaymentStatus } from "../enum/orders.enum";
import {
    buildLines,
    calculateTotals,
    CheckoutLine,
    findLineProblems,
    generateOrderCode,
} from "../utils/create-orders.utils";
import { assertTransition } from "../utils/order-status.util";

@Injectable()
export class OrderCheckoutHelper {
    constructor(private readonly cartService: CartService) {}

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

        await this.restockOrder(manager, order.id, actorId);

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

    private async restockOrder(
        manager: EntityManager,
        orderId: string,
        actorId: string,
    ) {
        // order_item có UNIQUE (orderId, variantId) nên mỗi variant đúng một dòng
        const items = await manager.find(OrderItem, {
            where: { orderId },
            order: { variantId: "ASC" },
        });

        const variants = await manager.find(ProductVariant, {
            where: { id: In(items.map((i) => i.variantId)) },
            order: { id: "ASC" },
            lock: { mode: "pessimistic_write" },
        });
        const variantById = new Map(variants.map((v) => [v.id, v]));

        const movements = [];
        for (const item of items) {
            // FK RESTRICT đảm bảo variant luôn tồn tại, kể cả khi đã isActive = false
            const variant = variantById.get(item.variantId)!;
            const after = variant.stockQuantity + item.quantity;

            await manager.update(ProductVariant, variant.id, {
                stockQuantity: after,
            });
            movements.push({
                variantId: variant.id,
                orderId,
                type: StockMovementType.RESTOCK,
                quantityChange: item.quantity,
                quantityAfter: after,
                createdBy: actorId,
            });
        }

        await manager.insert(StockMovement, movements);
    }

    async updateOrderStatus(
        manager: EntityManager,
        order: Order,
        status: OrderStatus,
        staffId: string,
    ) {
        assertTransition(order.orderStatus, status);

        await manager.insert(OrderStatusHistory, {
            orderId: order.id,
            fromStatus: order.orderStatus,
            toStatus: status,
            changedBy: staffId,
        });
    }
}
