import { Type } from "class-transformer";
import { IsDate, IsEnum, IsOptional } from "class-validator";

import { DateSort, OrderStatus } from "../enum/orders.enum";
import { PaginationDto } from "./pagination.dto";

export class ListMyOrdersQueryDto extends PaginationDto {
    /** Không gửi = tất cả trạng thái */
    @IsOptional()
    @IsEnum(OrderStatus)
    orderStatus?: OrderStatus;

    /** Bao gồm mốc này: createDate >= fromDate. Gửi dạng ISO có múi giờ, vd 2026-12-01T00:00:00+07:00 */
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    fromDate?: Date;

    /** KHÔNG bao gồm mốc này: createDate < toDate (để lấy trọn một ngày, gửi 00:00 của ngày kế tiếp) */
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    toDate?: Date;

    @IsOptional()
    @IsEnum(DateSort)
    sort: DateSort = DateSort.NEWEST;
}
