import {
    Check,
    Column,
    CreateDateColumn,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from "typeorm";

import { User } from "../../database/entities";
import { Order } from "../../orders/entities/order.entity";
import { ProductVariant } from "../../product/enities/product-variant.entity";
import { StockMovementType } from "../stock.enum";

/**
 * Sổ cái kho: CHỈ INSERT, không bao giờ update/delete trong code.
 * Mọi thay đổi product_variant.stockQuantity phải đi kèm một dòng ở đây,
 * trong CÙNG transaction.
 */
@Entity("stock_movement")
@Index("IDX_stock_movement_variant_created", ["variantId", "createDate"])
@Check("CHK_stock_movement_change", `"quantityChange" <> 0`)
@Check("CHK_stock_movement_after", `"quantityAfter" >= 0`)
@Check(
    "CHK_stock_movement_direction",
    `("type" IN ('receive','restock') AND "quantityChange" > 0) OR ("type" = 'sale' AND "quantityChange" < 0) OR "type" = 'adjust'`,
)
@Check(
    "CHK_stock_movement_order",
    `"type" NOT IN ('sale','restock') OR "orderId" IS NOT NULL`,
)
export class StockMovement {
    @PrimaryGeneratedColumn("uuid")
    id: string;

    @Column({ type: "uuid" })
    variantId: string;

    // RESTRICT: variant đã có lịch sử kho thì không xóa cứng được
    @ManyToOne(() => ProductVariant, { nullable: false, onDelete: "RESTRICT" })
    @JoinColumn({ name: "variantId" })
    variant: ProductVariant;

    @Index()
    @Column({ type: "uuid", nullable: true })
    orderId: string | null;

    @ManyToOne(() => Order, { nullable: true, onDelete: "RESTRICT" })
    @JoinColumn({ name: "orderId" })
    order: Order | null;

    @Column({
        type: "enum",
        enum: StockMovementType,
        enumName: "stock_movement_type",
    })
    type: StockMovementType;

    /** Có dấu: + nhập/hoàn, - bán/hao hụt */
    @Column({ type: "int" })
    quantityChange: number;

    /** Tồn kho SAU thay đổi, để đối soát nhanh */
    @Column({ type: "int" })
    quantityAfter: number;

    /** Người thực hiện: nhân viên chỉnh kho, hoặc khách đặt hàng (type = sale) */
    @Column({ type: "uuid", nullable: true })
    createdBy: string | null;

    @ManyToOne(() => User, { nullable: true, onDelete: "SET NULL" })
    @JoinColumn({ name: "createdBy" })
    creator: User | null;

    @Column({ type: "varchar", length: 255, nullable: true })
    note: string | null;

    @CreateDateColumn({ type: "timestamptz" })
    createDate: Date;
}
