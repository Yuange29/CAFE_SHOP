import { Transform } from "class-transformer";
import {
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    NotEquals,
} from "class-validator";

import { trim } from "../../product/dto/create-product-image.dto";
import { StockMovementType } from "../stock.enum";

/** Chỉnh kho thủ công. Bán hàng và hoàn kho do hệ thống ghi, không qua DTO này. */
export class AdjustStockDto {
    @IsIn([StockMovementType.RECEIVE, StockMovementType.ADJUST])
    type: StockMovementType.RECEIVE | StockMovementType.ADJUST;

    /** > 0: nhập thêm, < 0: xuất/hao hụt. type = receive thì bắt buộc > 0 (service kiểm tra) */
    @IsInt()
    @Min(-1_000_000)
    @Max(1_000_000)
    @NotEquals(0, { message: "delta không được bằng 0" })
    delta: number;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(255)
    note?: string;
}
