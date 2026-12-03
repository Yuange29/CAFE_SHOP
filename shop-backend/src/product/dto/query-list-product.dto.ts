import { Type } from "class-transformer";
import {
    IsEnum,
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
} from "class-validator";

import { ProductSort } from "../../common/enums/product.enum";

export class ListProductQueryDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page: number = 1;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    limit: number = 12;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    categorySlug?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    q?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    brand?: string;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    minPrice?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    @Max(9_999_999)
    maxPrice?: number;

    @IsOptional()
    @IsEnum(ProductSort)
    sort?: ProductSort = ProductSort.NEWEST;
}
