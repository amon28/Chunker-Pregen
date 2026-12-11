package com.hivemc.chunker.conversion.intermediate.column.entity;

import com.hivemc.chunker.conversion.intermediate.column.chunk.itemstack.ChunkerItemStack;
import it.unimi.dsi.fastutil.bytes.Byte2ObjectAVLTreeMap;
import org.jetbrains.annotations.Nullable;

import java.util.Objects;

/**
 * Represents an entity which holds an inventory that may also be filled by a loot table (e.g. chest minecarts).
 */
public abstract class ContainerEntity extends Entity {
    private final Byte2ObjectAVLTreeMap<ChunkerItemStack> items = new Byte2ObjectAVLTreeMap<>();
    @Nullable
    private String lootTable;
    private long lootTableSeed;

    /**
     * Get the items inside the container, keyed by slot.
     *
     * @return the mutable map of items.
     */
    public Byte2ObjectAVLTreeMap<ChunkerItemStack> getItems() {
        return items;
    }

    /**
     * Get the loot table (Java/Chunker format, e.g. minecraft:chests/abandoned_mineshaft).
     *
     * @return the loot table or null if none.
     */
    public @Nullable String getLootTable() {
        return lootTable;
    }

    /**
     * Set the loot table (Java/Chunker format).
     *
     * @param lootTable the loot table or null if none.
     */
    public void setLootTable(@Nullable String lootTable) {
        this.lootTable = lootTable;
    }

    /**
     * Get the loot table seed.
     *
     * @return the seed, 0 if random.
     */
    public long getLootTableSeed() {
        return lootTableSeed;
    }

    /**
     * Set the loot table seed.
     *
     * @param lootTableSeed the seed, 0 if random.
     */
    public void setLootTableSeed(long lootTableSeed) {
        this.lootTableSeed = lootTableSeed;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof ContainerEntity that)) return false;
        if (!super.equals(o)) return false;
        return getLootTableSeed() == that.getLootTableSeed() && Objects.equals(getItems(), that.getItems()) && Objects.equals(getLootTable(), that.getLootTable());
    }

    @Override
    public int hashCode() {
        return Objects.hash(super.hashCode(), getItems(), getLootTable(), getLootTableSeed());
    }
}
