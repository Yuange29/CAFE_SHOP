export enum StockMovementType {
    RECEIVE = "receive", // nhập hàng (quantityChange > 0)
    ADJUST = "adjust", // chỉnh tay, kiểm kê (cộng hoặc trừ)
    SALE = "sale", // checkout (quantityChange < 0, có orderId)
    RESTOCK = "restock", // hoàn kho do hủy/từ chối đơn (quantityChange > 0, có orderId)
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
