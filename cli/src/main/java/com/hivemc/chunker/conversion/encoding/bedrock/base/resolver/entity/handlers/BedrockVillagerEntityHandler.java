package com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.entity.handlers;

import com.hivemc.chunker.conversion.encoding.base.resolver.entity.EntityHandler;
import com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.BedrockResolvers;
import com.hivemc.chunker.conversion.intermediate.column.entity.VillagerEntity;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerVanillaEntityType;
import com.hivemc.chunker.nbt.TagType;
import com.hivemc.chunker.nbt.tags.collection.CompoundTag;
import com.hivemc.chunker.nbt.tags.collection.ListTag;
import com.hivemc.chunker.nbt.tags.primitive.StringTag;
import org.jetbrains.annotations.NotNull;

import com.hivemc.chunker.nbt.tags.Tag;

import java.util.List;
import java.util.Map;

/**
 * Handler for Bedrock villagers (minecraft:villager_v2).
 * The entity definition list mirrors what the vanilla villager_v2 behavior adds when it spawns, so the
 * villager has its AI, schedule and look without needing a spawn event.
 */
public class BedrockVillagerEntityHandler extends EntityHandler<BedrockResolvers, CompoundTag, VillagerEntity> {
    private static final int NITWIT_VARIANT = 14;
    private static final int SKIN_COUNT = 6;

    public BedrockVillagerEntityHandler() {
        super(ChunkerVanillaEntityType.VILLAGER, VillagerEntity.class, VillagerEntity::new);
    }

    @Override
    public void read(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag input, @NotNull VillagerEntity value) {
        value.setNitwit(input.getInt("Variant", 0) == NITWIT_VARIANT);
        value.setBiomeType(VillagerEntity.VillagerBiomeType.fromBedrock(input.getInt("MarkVariant", 0)));
        value.setBaby(input.getByte("IsBaby", (byte) 0) != 0);
        String name = input.getString("CustomName", null);
        value.setCustomName(name == null || name.isEmpty() ? null : name);
    }

    private static CompoundTag attribute(String name, float base, float min, float max) {
        CompoundTag tag = new CompoundTag(4);
        tag.put("Base", base);
        tag.put("DefaultMax", max);
        tag.put("DefaultMin", min);
        tag.put("Name", name);
        return tag;
    }

    @Override
    public void write(@NotNull BedrockResolvers resolvers, @NotNull CompoundTag output, @NotNull VillagerEntity value) {
        // A stable skin per villager, based on its position
        int skin = Math.floorMod((int) Math.floor(value.getPositionX()) * 31 + (int) Math.floor(value.getPositionZ()), SKIN_COUNT);

        ListTag<StringTag, String> definitions = new ListTag<>(TagType.STRING, 8);
        definitions.add(new StringTag("+minecraft:villager_v2"));
        definitions.add(new StringTag("+villager_skin_" + skin));
        if (value.isBaby()) {
            for (String group : List.of("baby", "child_schedule")) definitions.add(new StringTag("+" + group));
        } else if (value.isNitwit()) {
            for (String group : List.of("adult", "make_and_receive_love", "nitwit", "behavior_peasant", "jobless_schedule")) definitions.add(new StringTag("+" + group));
        } else {
            for (String group : List.of("adult", "make_and_receive_love", "unskilled", "behavior_peasant", "basic_schedule")) definitions.add(new StringTag("+" + group));
        }
        if (value.getBiomeType().getBedrockGroup() != null) {
            definitions.add(new StringTag("+" + value.getBiomeType().getBedrockGroup()));
        }
        output.put("definitions", definitions);

        // Component values the groups above set, as the game saves them
        output.put("SkinID", skin);
        output.put("MarkVariant", value.getBiomeType().getBedrockMarkVariant());
        if (value.isBaby()) {
            output.put("IsBaby", (byte) 1);
        } else {
            output.put("Variant", value.isNitwit() ? NITWIT_VARIANT : 0);
        }
        output.put("Persistent", (byte) 1);

        // Attributes, as the game saves them for a villager. Without "minecraft:movement" the villager doesn't
        // get its normal 0.5 speed and runs around far too fast.
        ListTag<CompoundTag, Map<String, Tag<?>>> attributes = new ListTag<>(TagType.COMPOUND, 3);
        attributes.add(attribute("minecraft:health", 20.0f, 0.0f, 20.0f));
        attributes.add(attribute("minecraft:follow_range", 128.0f, 0.0f, 2048.0f));
        attributes.add(attribute("minecraft:movement", 0.5f, 0.0f, Float.MAX_VALUE));
        output.put("Attributes", attributes);

        if (value.getCustomName() != null) {
            output.put("CustomName", value.getCustomName());
            output.put("CustomNameVisible", (byte) 1);
        }
    }
}
