package com.hivemc.chunker.conversion.encoding.java.base.resolver.entity.handlers;

import com.hivemc.chunker.conversion.encoding.base.resolver.entity.EntityHandler;
import com.hivemc.chunker.conversion.encoding.java.base.resolver.JavaResolvers;
import com.hivemc.chunker.conversion.intermediate.column.chunk.itemstack.ChunkerItemStack;
import com.hivemc.chunker.conversion.intermediate.column.entity.ContainerEntity;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerEntityType;
import com.hivemc.chunker.nbt.TagType;
import com.hivemc.chunker.nbt.tags.Tag;
import com.hivemc.chunker.nbt.tags.collection.CompoundTag;
import com.hivemc.chunker.nbt.tags.collection.ListTag;
import it.unimi.dsi.fastutil.bytes.Byte2ObjectMap;
import org.jetbrains.annotations.NotNull;

import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;

/**
 * Handler for Java container entities (chest / hopper minecarts): items, loot table and seed.
 */
public class JavaContainerEntityHandler<T extends ContainerEntity> extends EntityHandler<JavaResolvers, CompoundTag, T> {
    private final boolean enableLootTables;

    public JavaContainerEntityHandler(ChunkerEntityType type, Class<T> entityClass, Supplier<T> constructor, boolean enableLootTables) {
        super(type, entityClass, constructor);
        this.enableLootTables = enableLootTables;
    }

    @Override
    public void read(@NotNull JavaResolvers resolvers, @NotNull CompoundTag input, @NotNull T value) {
        ListTag<CompoundTag, Map<String, Tag<?>>> items = input.getList("Items", CompoundTag.class, null);
        if (items != null) {
            byte index = 0;
            for (CompoundTag itemTag : items) {
                byte slot = itemTag.getByte("Slot", index);
                value.getItems().put(slot, resolvers.readItem(itemTag));
                index++;
            }
        }

        String lootTable = input.getString("LootTable", null);
        if (enableLootTables && lootTable != null && !lootTable.isEmpty()) {
            value.setLootTable(lootTable);
            value.setLootTableSeed(input.getLong("LootTableSeed", 0L));
        }
    }

    @Override
    public void write(@NotNull JavaResolvers resolvers, @NotNull CompoundTag output, @NotNull T value) {
        ListTag<CompoundTag, Map<String, Tag<?>>> items = new ListTag<>(TagType.COMPOUND, value.getItems().size());
        for (Byte2ObjectMap.Entry<ChunkerItemStack> entry : value.getItems().byte2ObjectEntrySet()) {
            if (entry.getValue().getIdentifier().isAir()) continue;
            Optional<CompoundTag> item = resolvers.writeItem(entry.getValue());
            if (item.isEmpty()) continue;
            item.get().put("Slot", entry.getByteKey());
            items.add(item.get());
        }
        if (items.size() > 0) {
            output.put("Items", items);
        }

        if (enableLootTables && value.getLootTable() != null && !value.getLootTable().isEmpty()) {
            output.put("LootTable", value.getLootTable());
            if (value.getLootTableSeed() != 0L) {
                output.put("LootTableSeed", value.getLootTableSeed());
            }
        }
    }
}
