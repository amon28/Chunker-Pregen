package com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.blockentity.handlers;

import com.hivemc.chunker.conversion.encoding.base.resolver.blockentity.BlockEntityHandler;
import com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.BedrockResolvers;
import com.hivemc.chunker.conversion.intermediate.column.blockentity.DecoratedPotBlockEntity;
import com.hivemc.chunker.conversion.intermediate.column.chunk.identifier.ChunkerItemStackIdentifier;
import com.hivemc.chunker.conversion.intermediate.column.chunk.itemstack.ChunkerItemStack;
import com.hivemc.chunker.mapping.identifier.Identifier;
import com.hivemc.chunker.nbt.TagType;
import com.hivemc.chunker.nbt.tags.collection.CompoundTag;
import com.hivemc.chunker.nbt.tags.collection.ListTag;
import com.hivemc.chunker.nbt.tags.primitive.StringTag;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayList;
import java.util.List;

/**
 * Handler for decorated pots.
 */
public class BedrockDecoratedPotBlockEntityHandler extends BlockEntityHandler<BedrockResolvers, CompoundTag, DecoratedPotBlockEntity> {
    private final boolean enableLootTables;

    public BedrockDecoratedPotBlockEntityHandler() {
        this(true);
    }

    public BedrockDecoratedPotBlockEntityHandler(boolean enableLootTables) {
        super("DecoratedPot", DecoratedPotBlockEntity.class, DecoratedPotBlockEntity::new);
        this.enableLootTables = enableLootTables;
    }

    @Override
    public void read(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag input, @NotNull DecoratedPotBlockEntity value) {
        // Loot table, read first as the sherd logic below may return early
        String lootTable = input.getString("LootTable", null);
        if (enableLootTables && lootTable != null && !lootTable.isEmpty()) {
            value.setLootTable(BedrockRandomizableContainerBlockEntityHandler.bedrockLootTableToChunker(lootTable));
            value.setLootTableSeed(input.getInt("LootTableSeed", 0));
        }

        String tagName = input.contains("sherds") ? "sherds" : "shards";
        List<String> sherds = input.getListValues(tagName, StringTag.class, null);
        if (sherds != null && !sherds.isEmpty()) {
            List<ChunkerItemStackIdentifier> items = new ArrayList<>(sherds.size());
            for (String sherd : sherds) {
                items.add(resolvers.readItemIdentifier(new Identifier(sherd)).getIdentifier());
            }

            // We'll set the sherds that are present
            value.setBack(items.get(0));
            if (sherds.size() == 1) return;
            value.setLeft(items.get(1));

            if (sherds.size() == 2) return;
            value.setRight(items.get(2));

            if (sherds.size() == 3) return;
            value.setFront(items.get(3));
        }

        // Read item
        CompoundTag item = input.getCompound("item");
        if (item != null) {
            value.setItem(resolvers.readItem(item));
        }
    }

    @Override
    public void write(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag output, @NotNull DecoratedPotBlockEntity value) {
        ListTag<StringTag, String> sherds = new ListTag<>(TagType.STRING, 4);
        sherds.add(new StringTag(resolvers.writeItemIdentifier(new ChunkerItemStack(value.getBack())).getIdentifier()));
        sherds.add(new StringTag(resolvers.writeItemIdentifier(new ChunkerItemStack(value.getLeft())).getIdentifier()));
        sherds.add(new StringTag(resolvers.writeItemIdentifier(new ChunkerItemStack(value.getRight())).getIdentifier()));
        sherds.add(new StringTag(resolvers.writeItemIdentifier(new ChunkerItemStack(value.getFront())).getIdentifier()));

        output.put(resolvers.dataVersion().getVersion().isLessThan(1, 20, 0) ? "shards" : "sherds", sherds);

        // Write the item stored in the pot (1.20.50 and above)
        if (resolvers.dataVersion().getVersion().isGreaterThanOrEqual(1, 20, 50)) {
            if (value.getItem() != null && !value.getItem().getIdentifier().isAir()) {
                resolvers.writeItem(value.getItem()).ifPresent(item -> output.put("item", item));
            }
        }

        // Loot table (dropped when the pot is broken)
        if (enableLootTables && value.getLootTable() != null && !value.getLootTable().isEmpty()
                && !BedrockRandomizableContainerBlockEntityHandler.UNSUPPORTED_LOOT_TABLES.contains(value.getLootTable())) {
            output.put("LootTable", BedrockRandomizableContainerBlockEntityHandler.chunkerLootTableToBedrock(value.getLootTable()));
            if (value.getLootTableSeed() != 0L) {
                output.put("LootTableSeed", (int) value.getLootTableSeed());
            }
        }
    }
}
