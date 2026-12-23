export enum OrderStatus {
    PENDING = "pending",
    PREPARING = "preparing",
    READY_FOR_DELIVERY = "ready_for_delivery",
    DELIVERED = "delivered",
    COMPLETED = "completed",
    REJECTED = "rejected",
    CANCELLED = "cancelled",
}

export enum PaymentMethod {
    COD = "cod",
    BANK_TRANSFER = "bank_transfer",
}

export enum PaymentStatus {
    UNPAID = "unpaid",
    PAID = "paid",
    REFUNDED = "refunded",
}

export enum QueueSort {
    OLDEST = "oldest",
    NEWEST = "newest",
}

export enum DateSort {
    NEWEST = "newest",
    OLDEST = "oldest",
}

//----------------RE ORDER
export type ReorderResult =
    | "added" // đã đưa vào giỏ đủ số lượng
    | "reduced" // đưa vào nhưng ít hơn lần trước (hết tồn hoặc chạm giới hạn mỗi dòng)
    | "unchanged" // giỏ đã có sẵn đủ số lượng
    | "unavailable" // ngừng bán hoặc không còn
    | "out_of_stock"
    | "cart_full"; // giỏ đã đủ số dòng tối đa

export type ReorderPlan = {
    report: ReorderLine[];
    toUpdate: {
        id: string;
        quantity: number;
    }[];
    toInsert: {
        cartId: string;
        variantId: string;
        quantity: number;
    }[];
};

export interface ReorderLine {
    variantId: string;
    productName: string;
    variantName: string;
    requested: number;
    quantityInCart: number;
    result: ReorderResult;
}

export const USABLE: ReorderResult[] = ["added", "reduced", "unchanged"];
