import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    UseGuards,
} from "@nestjs/common";

import { Permission } from "../auth/decorators/permission.decorator";
import { JwtAccessAuthGuard } from "../auth/guards/jwt-access.guard";
import { PermissionsGuard } from "../auth/guards/permissions.guard";
import { PermissionAction } from "../common/enums/permission.enum";
import { CategoryService } from "./category.service";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";

@Controller("category")
export class CategoryController {
    constructor(private readonly categoryService: CategoryService) {}

    @UseGuards(JwtAccessAuthGuard, PermissionsGuard)
    @Permission(PermissionAction.ADJUST_CATEGORY)
    @Post()
    async createCategory(@Body() dto: CreateCategoryDto) {
        return await this.categoryService.createCategory(dto);
    }

    @Get("slug/:slug")
    async getBySlug(@Param("slug") slug: string) {
        return await this.categoryService.getBySlug(slug);
    }

    @Get("tree")
    async getTree() {
        return await this.categoryService.getTree();
    }

    @UseGuards(JwtAccessAuthGuard, PermissionsGuard)
    @Permission()
    @Get("branch/:categoryId")
    async getBranchCategoryIds(@Param("categoryId") categoryId: string) {
        return await this.categoryService.getBranchCategoryIds(categoryId);
    }

    @UseGuards(JwtAccessAuthGuard, PermissionsGuard)
    @Permission()
    @Get("admin/tree")
    async getCategoryTree() {
        return await this.categoryService.getCategoryTree();
    }

    @UseGuards(JwtAccessAuthGuard, PermissionsGuard)
    @Permission(PermissionAction.ADJUST_CATEGORY)
    @Patch(":id")
    async updateCategory(
        @Param("id") id: string,
        @Body() dto: UpdateCategoryDto,
    ) {
        return await this.categoryService.updateCategory(id, dto);
    }

    @UseGuards(JwtAccessAuthGuard, PermissionsGuard)
    @Permission(PermissionAction.ADJUST_CATEGORY)
    @Delete(":id")
    async removeCategory(@Param("id") id: string) {
        return await this.categoryService.removeCategory(id);
    }
}
