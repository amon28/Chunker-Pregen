package com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.entity.handlers;

import com.hivemc.chunker.conversion.encoding.base.resolver.entity.EntityHandler;
import com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.BedrockResolvers;
import com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.blockentity.handlers.BedrockRandomizableContainerBlockEntityHandler;
import com.hivemc.chunker.conversion.intermediate.column.chunk.itemstack.ChunkerItemStack;
import com.hivemc.chunker.conversion.intermediate.column.entity.ContainerEntity;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerEntityType;
import com.hivemc.chunker.nbt.TagType;
import com.hivemc.chunker.nbt.tags.Tag;
import com.hivemc.chunker.nbt.tags.collection.CompoundTag;
import com.hivemc.chunker.nbt.tags.collection.ListTag;
import com.hivemc.chunker.nbt.tags.primitive.FloatTag;
import com.hivemc.chunker.nbt.tags.primitive.StringTag;
import it.unimi.dsi.fastutil.bytes.Byte2ObjectMap;
import org.jetbrains.annotations.NotNull;

import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;

/**
 * Handler for Bedrock container entities (chest / hopper minecarts): items, loot table and seed.
 * Bedrock stores minecart positions 0.35 blocks higher than Java, so the Y position is adjusted.
 */
public class BedrockContainerEntityHandler<T extends ContainerEntity> extends EntityHandler<BedrockResolvers, CompoundTag, T> {
    /**
     * Height difference between a Java minecart position and the Bedrock one.
     */
    public static final double MINECART_Y_OFFSET = 0.35;
    private final String definition;
    private final boolean enableLootTables;

    public BedrockContainerEntityHandler(ChunkerEntityType type, Class<T> entityClass, Supplier<T> constructor, String definition, boolean enableLootTables) {
        super(type, entityClass, constructor);
        this.definition = definition;
        this.enableLootTables = enableLootTables;
    }

    @Override
    public void read(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag input, @NotNull T value) {
        value.setPositionY(value.getPositionY() - MINECART_Y_OFFSET);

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
            value.setLootTable(BedrockRandomizableContainerBlockEntityHandler.bedrockLootTableToChunker(lootTable));
            value.setLootTableSeed(input.getInt("LootTableSeed", 0));
        }
    }

    @Override
    public void write(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag output, @NotNull T value) {
        // Position (the base entity handler has already written it, replace with the Bedrock offset)
        ListTag<FloatTag, Float> pos = new ListTag<>(TagType.FLOAT, 3);
        pos.add(new FloatTag((float) value.getPositionX()));
        pos.add(new FloatTag((float) (value.getPositionY() + MINECART_Y_OFFSET)));
        pos.add(new FloatTag((float) value.getPositionZ()));
        output.put("Pos", pos);

        // Entity definition list, as written by the game for vanilla minecarts
        ListTag<StringTag, String> definitions = new ListTag<>(TagType.STRING, 1);
        definitions.add(new StringTag(definition));
        output.put("definitions", definitions);
        output.put("Persistent", (byte) 1);

        // Items
        ListTag<CompoundTag, Map<String, Tag<?>>> items = new ListTag<>(TagType.COMPOUND, value.getItems().size());
        for (Byte2ObjectMap.Entry<ChunkerItemStack> entry : value.getItems().byte2ObjectEntrySet()) {
            if (entry.getValue().getIdentifier().isAir()) continue;
            Optional<CompoundTag> item = resolvers.writeItem(entry.getValue());
            if (item.isEmpty()) continue;
            item.get().put("Slot", entry.getByteKey());
            items.add(item.get());
        }
        output.put("Items", items);

        // Loot table
        if (enableLootTables && value.getLootTable() != null && !value.getLootTable().isEmpty()
                && !BedrockRandomizableContainerBlockEntityHandler.UNSUPPORTED_LOOT_TABLES.contains(value.getLootTable())) {
            output.put("LootTable", BedrockRandomizableContainerBlockEntityHandler.chunkerLootTableToBedrock(value.getLootTable()));
            if (value.getLootTableSeed() != 0L) {
                output.put("LootTableSeed", (int) value.getLootTableSeed());
            }
        }
    }
}
