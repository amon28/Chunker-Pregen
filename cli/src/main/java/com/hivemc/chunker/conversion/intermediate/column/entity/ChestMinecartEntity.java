package com.hivemc.chunker.conversion.intermediate.column.entity;

import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerEntityType;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerVanillaEntityType;

/**
 * Represents a minecart with a chest (27 slots).
 */
public class ChestMinecartEntity extends ContainerEntity {
    @Override
    public ChunkerEntityType getEntityType() {
        return ChunkerVanillaEntityType.CHEST_MINECART;
    }
}
