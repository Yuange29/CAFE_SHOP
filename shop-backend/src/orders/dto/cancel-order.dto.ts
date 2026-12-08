import { Transform } from "class-transformer";
import { IsString, MaxLength, MinLength } from "class-validator";

import { trim } from "../../product/dto/create-product-image.dto";

export class CancelOrderDto {
    @Transform(trim)
    @IsString()
    @MinLength(3)
    @MaxLength(250)
    reason: string;
}
