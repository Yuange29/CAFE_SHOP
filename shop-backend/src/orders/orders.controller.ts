import { Controller } from "@nestjs/common";

import { OrdersService } from "./orders.service";

@Controller("orders")
export class OrdersController {
    constructor(private readonly orderService: OrdersService) {}

    // POST /orders (đặt hàng)	CREATE_ORDER	Làm trước, phần khó nhất
    // GET /orders	GET_ORDER	Đơn của chính mình, phân trang
    // GET /orders/:id	GET_ORDER	Kèm items và lịch sử trạng thái, kiểm tra đơn thuộc về mình
    // PATCH /orders/:id/cancel	CREATE_ORDER	Chỉ khi đơn còn pending

    // GET /admin/orders	MANAGE_ORDER	Lọc theo trạng thái, mã đơn, ngày
    // GET /admin/orders/:id	MANAGE_ORDER	Đầy đủ thông tin giao hàng
    // PATCH /admin/orders/:id/status	MANAGE_ORDER	Duyệt, từ chối, chuẩn bị, giao, hoàn tất
    // PATCH /admin/orders/:id/payment	MANAGE_ORDER	Xác nhận đã thanh toán (chuyển khoản)
}
