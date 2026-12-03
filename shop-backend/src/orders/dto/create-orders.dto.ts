import { Transform } from "class-transformer";
import {
    IsEnum,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
    MinLength,
} from "class-validator";

import { trim } from "../../product/dto/create-product-image.dto";
import { PaymentMethod } from "../enum/orders.enum";

// 0xxxxxxxxx hoặc +84xxxxxxxxx (9-10 chữ số sau đầu số)
const VN_PHONE = /^(?:\+84|0)\d{9,10}$/;

/**
 * Không nhận từ client: giá, phí ship, tổng tiền, trạng thái, userId.
 * Server tự tính / lấy từ JWT.
 */
export class CreateOrderDto {
    @IsEnum(PaymentMethod)
    paymentMethod: PaymentMethod;

    @Transform(trim)
    @IsString()
    @MinLength(2)
    @MaxLength(100)
    shippingRecipientName: string;

    // bỏ khoảng trắng, dấu chấm, gạch ngang trước khi kiểm tra
    @Transform(({ value }) =>
        typeof value === "string" ? value.replace(/[\s.-]/g, "") : value,
    )
    @Matches(VN_PHONE, { message: "Số điện thoại không hợp lệ" })
    shippingRecipientPhone: string;

    @Transform(trim)
    @IsString()
    @MinLength(5)
    @MaxLength(200)
    shippingAddressLine: string;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(100)
    shippingWard?: string;

    @Transform(trim)
    @IsString()
    @MinLength(2)
    @MaxLength(100)
    shippingProvince: string;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(500)
    customerNote?: string;
}
