export enum OrderStatus {
    PENDING = "pending",
    CONFIRMED = "confirmed",
    PREPARING = "preparing",
    READY_FOR_DELIVERY = "ready_for_delivery",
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
