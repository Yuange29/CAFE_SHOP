/**
 * Hàm thuần của checkout: không đụng DB nên test được trực tiếp, không cần mock.
 * Chỉnh import cho khớp project.
 */

import { randomBytes } from "crypto";

import { CartItem } from "../../cart/entities/cart-item.entity";
import { ProductStatus } from "../../common/enums/product.enum";
import { ProductVariant } from "../../product/enities/product-variant.entity";
import { Product } from "../../product/enities/product.entity";

export const SHIPPING_FEE = 30_000; // cố định; chuyển sang config khi cần đổi không deploy

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** DH + yymmdd + 6 ký tự hex, ví dụ DH261203A1B2C3 */
export function generateOrderCode(now = new Date()): string {
    const yymmdd = now.toISOString().slice(2, 10).replace(/-/g, "");
    return `DH${yymmdd}${randomBytes(3).toString("hex").toUpperCase()}`;
}

export interface CheckoutLine {
    item: CartItem;
    variant: ProductVariant;
    product: Product;
}

export interface LineProblem {
    variantId: string;
    reason: string;
}

/** Gom TẤT CẢ dòng không đặt được, để khách sửa giỏ một lần */
export function findLineProblems(
    cartItems: CartItem[],
    variantById: Map<string, ProductVariant>,
    productById: Map<string, Product>,
): LineProblem[] {
    const problems: LineProblem[] = [];

    for (const item of cartItems) {
        const variant = variantById.get(item.variantId);
        const product = variant && productById.get(variant.productId);

        if (
            !variant ||
            !product ||
            !variant.isActive ||
            product.status !== ProductStatus.ACTIVE
        ) {
            problems.push({ variantId: item.variantId, reason: "unavailable" });
        } else if (variant.stockQuantity < item.quantity) {
            problems.push({
                variantId: variant.id,
                reason: `insufficient_stock: available ${variant.stockQuantity}, requested ${item.quantity}`,
            });
        }
    }
    return problems;
}

/** Chỉ gọi sau khi findLineProblems trả mảng rỗng (mọi variant/product đều tồn tại) */
export function buildLines(
    cartItems: CartItem[],
    variantById: Map<string, ProductVariant>,
    productById: Map<string, Product>,
): CheckoutLine[] {
    return cartItems.map((item) => {
        const variant = variantById.get(item.variantId)!;
        return { item, variant, product: productById.get(variant.productId)! };
    });
}

/** Tiền tính từ dữ liệu variant đã khóa, không tin giá nào từ client hay từ giỏ */
export function calculateTotals(lines: CheckoutLine[]) {
    const subtotal = round2(
        lines.reduce((sum, l) => sum + l.variant.price * l.item.quantity, 0),
    );
    const discount = 0;
    const shippingFee = SHIPPING_FEE;
    const total = round2(subtotal - discount + shippingFee);
    return { subtotal, discount, shippingFee, total };
}
