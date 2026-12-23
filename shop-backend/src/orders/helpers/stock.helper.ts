import { EntityManager, In } from "typeorm";

import { Injectable } from "@nestjs/common";

import { ProductVariant } from "../../product/enities/product-variant.entity";
import { StockMovement } from "../../stock/entities/stock-movement.entity";
import { StockMovementType } from "../../stock/stock.enum";
import { OrderItem } from "../entities/order-item.entity";

@Injectable()
export class StockHelper {
    // restock byb order
    async restockOrder(
        manager: EntityManager,
        orderId: string,
        actorId: string,
    ) {
        const items = await manager.find(OrderItem, {
            where: { orderId },
            order: { variantId: "ASC" },
        });

        const variants = await manager.find(ProductVariant, {
            where: { id: In(items.map((i) => i.variantId)) },
            order: { id: "ASC" },
            lock: { mode: "pessimistic_write" },
        });

        const variantIds = new Map(variants.map((v) => [v.id, v]));

        const movements = [];

        for (const item of items) {
            const variant = variantIds.get(item.variantId)!;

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
                createBy: actorId,
            });

            await manager.insert(StockMovement, movements);
        }
    }
}
