package com.hivemc.chunker.conversion.intermediate.column.entity;

import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerEntityType;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerVanillaEntityType;

/**
 * Represents a minecart with a hopper (5 slots).
 */
public class HopperMinecartEntity extends ContainerEntity {
    @Override
    public ChunkerEntityType getEntityType() {
        return ChunkerVanillaEntityType.HOPPER_MINECART;
    }
}
