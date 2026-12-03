export enum PermissionAction {
    // cart
    // orders
    CREATE_ORDER = "CREATE_ORDER",
    // product
    CREATE_PRODUCT = "CREATE_PRODUCT",
    UPDATE_PRODUCT = "UPDATE_PRODUCT",
    UPDATE_VARIANT = "UPDATE_VARIANT",
    ADD_VARIANT = "ADD_VARIANT",
    ADJUST_STOCK = "ADJUST_STOCK",
    ADJUST_IMAGE = "ADJUST_IMAGE",
    // category
    ADJUST_CATEGORY = "ADJUST_CATEGORY",
    CART = "CART",
    CREATE = "CREATE",
    READ = "READ",
    UPDATE = "UPDATE",
    DELETE = "DELETE",
    EXPORT = "EXPORT",
    IMPORT = "IMPORT",
    VIEW = "VIEW",
    MANAGE = "MANAGE",
    APPROVE = "APPROVE",
}

export const PERMISSION_ACTIONS = Object.values(PermissionAction);
