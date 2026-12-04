import { randomBytes } from "crypto";
import { DataSource, EntityManager, In } from "typeorm";

import {
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { CartService } from "../cart/cart.service";
import { CartItem } from "../cart/entities/cart-item.entity";
import { Cart } from "../cart/entities/cart.entity";
import { ProductStatus } from "../common/enums/product.enum";
import { uniqueViolationField } from "../common/utils/db.util";
import { ProductVariant } from "../product/enities/product-variant.entity";
import { Product } from "../product/enities/product.entity";
import { StockMovement } from "../stock/entities/stock-movement.entity";
import { StockMovementType } from "../stock/stock.enum";
import { CreateOrderDto } from "./dto/create-orders.dto";
import { OrderItem } from "./entities/order-item.entity";
import { OrderStatusHistory } from "./entities/order-status-history.entity";
import { Order } from "./entities/order.entity";
import { OrderStatus, PaymentStatus } from "./enum/orders.enum";

const SHIPPING_FEE = 30_000;
const MAX_CODE_RETIRIES = 3;
const round2 = (num: number) => Math.round(num * 100) / 100;

function generateRandomCode(now = new Date()): string {
    const yyddmm = now.toISOString().slice(2, 10).replace(/-/g, "");
    return `DH${yyddmm}${randomBytes(3).toString("hex").toUpperCase()}`;
}

@Injectable()
export class OrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly cartService: CartService,
    ) {}

    // tạo order
    async createOrder(userId: string, dto: CreateOrderDto) {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.dataSource.transaction(async (manager) => {
                    this.placeOrder(manager, userId, dto);
                });
            } catch (e) {
                const field = uniqueViolationField(e)?.replace(/"/g, "");
                if (field == "orderCode" && attempt < MAX_CODE_RETIRIES)
                    continue;
                throw e;
            }
        }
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

    private async placeOrder(
        manager: EntityManager,
        userId: string,
        dto: CreateOrderDto,
    ) {
        const cart = await this.cartService.lockCart(manager, userId);

        const cartItems = await manager.find(CartItem, {
            where: { cartId: cart.id },
            order: { variantId: "ASC" },
        });

        if (cartItems.length === 0)
            throw new ConflictException("Cart is empty");

        const variants = await manager.find(ProductVariant, {
            where: { id: In(cartItems.map((item) => item.variantId)) },
            order: { id: "ASC" },
            lock: { mode: "pessimistic_write" },
        });

        const variantIds = new Map(variants.map((v) => [v.id, v]));

        const products = await manager.find(Product, {
            where: { id: In([...new Set(variants.map((v) => v.productId))]) },
            select: { id: true, name: true, status: true },
        });

        const productIds = new Map(products.map((p) => [p.id, p]));

        const problems: { variantId: string; reason: string }[] = [];
        for (const item of cartItems) {
            const variant = variantIds.get(item.variantId);
            const product = variant && productIds.get(variant.productId);

            if (
                !variant ||
                !product ||
                !variant.isActive ||
                product.status !== ProductStatus.ACTIVE
            ) {
                problems.push({
                    variantId: item.variantId,
                    reason: "Variant or product is inactive or does not exist",
                });
            } else if (variant.stockQuantity < item.quantity) {
                problems.push({
                    variantId: item.variantId,
                    reason: "Insufficient stock",
                });
            }
        }

        if (problems.length > 0) {
            throw new ConflictException({
                message: "Some items in the cart have issues",
                items: problems,
            });
        }

        const lines = cartItems.map((item) => {
            const variant = variantIds.get(item.variantId)!;
            return {
                item,
                variant,
                product: productIds.get(variant.productId)!,
            };
        });

        const subTotal = round2(
            lines.reduce(
                (sum, line) => sum + line.variant.price * line.item.quantity,
                0,
            ),
        );

        const discount = 0;

        const shipping_fee = SHIPPING_FEE;

        const total = round2(subTotal - discount + shipping_fee);

        const order = await manager.save(
            Order,
            manager.create(Order, {
                orderCode: generateRandomCode(),
                userId,
                orderStatus: OrderStatus.PENDING,
                paymentMethod: dto.paymentMethod,
                paymentStatus: PaymentStatus.UNPAID,
                subTotal,
                discount,
                shippingFee: shipping_fee,
                total,
                shippingAddressLine: dto.shippingAddressLine,
                shippingRecipientName: dto.shippingRecipientName,
                shippingRecipientPhone: dto.shippingRecipientPhone,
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

        for (const { item, variant } of lines) {
            await manager.update(ProductVariant, variant.id, {
                stockQuantity: variant.stockQuantity - item.quantity,
            });
        }

        await manager.insert(
            StockMovement,
            lines.map(({ item, variant }) => ({
                variantId: variant.id,
                orderId: order.id,
                quantityAfter: variant.stockQuantity - item.quantity,
                quantityChange: -item.quantity,
                type: StockMovementType.SALE,
                createdBy: userId,
            })),
        );

        await manager.delete(CartItem, { cartId: cart.id });

        return await manager.findOneOrFail(Order, {
            where: { id: order.id },
            relations: { items: true },
        });
    }
}
