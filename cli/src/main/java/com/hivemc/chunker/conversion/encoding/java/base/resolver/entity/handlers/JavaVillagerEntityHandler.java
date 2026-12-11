package com.hivemc.chunker.conversion.encoding.java.base.resolver.entity.handlers;

import com.hivemc.chunker.conversion.encoding.base.resolver.entity.EntityHandler;
import com.hivemc.chunker.conversion.encoding.java.base.resolver.JavaResolvers;
import com.hivemc.chunker.conversion.intermediate.column.entity.VillagerEntity;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerVanillaEntityType;
import com.hivemc.chunker.nbt.tags.Tag;
import com.hivemc.chunker.nbt.tags.collection.CompoundTag;
import com.hivemc.chunker.nbt.tags.primitive.StringTag;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/**
 * Handler for Java villagers: profession (nitwit or jobless), biome type, baby state and custom name.
 */
public class JavaVillagerEntityHandler extends EntityHandler<JavaResolvers, CompoundTag, VillagerEntity> {
    public JavaVillagerEntityHandler() {
        super(ChunkerVanillaEntityType.VILLAGER, VillagerEntity.class, VillagerEntity::new);
    }

    /**
     * Read the plain text of a Java custom name, which is either a text component compound or a string.
     */
    @Nullable
    static String readCustomName(@Nullable Tag<?> tag) {
        if (tag instanceof StringTag stringTag) {
            String value = stringTag.getValue();
            // Older versions store JSON text, keep it simple and take the "text" field if present
            if (value.startsWith("{") && value.contains("\"text\"")) {
                int start = value.indexOf("\"text\"");
                int open = value.indexOf('"', value.indexOf(':', start) + 1);
                int close = open >= 0 ? value.indexOf('"', open + 1) : -1;
                if (open >= 0 && close > open) return value.substring(open + 1, close);
            }
            if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
                return value.substring(1, value.length() - 1);
            }
            return value.isEmpty() ? null : value;
        }
        if (tag instanceof CompoundTag compoundTag) {
            return compoundTag.getString("text", null);
        }
        return null;
    }

    @Override
    public void read(@NotNull JavaResolvers resolvers, @NotNull CompoundTag input, @NotNull VillagerEntity value) {
        CompoundTag villagerData = input.getCompound("VillagerData");
        if (villagerData != null) {
            String profession = villagerData.getString("profession", "minecraft:none");
            value.setNitwit(profession.equals("minecraft:nitwit") || profession.equals("nitwit"));
            value.setBiomeType(VillagerEntity.VillagerBiomeType.fromJava(villagerData.getString("type", null)));
        }
        value.setBaby(input.getInt("Age", 0) < 0);
        value.setCustomName(readCustomName(input.get("CustomName")));
    }

    @Override
    public void write(@NotNull JavaResolvers resolvers, @NotNull CompoundTag output, @NotNull VillagerEntity value) {
        CompoundTag villagerData = new CompoundTag(3);
        villagerData.put("profession", value.isNitwit() ? "minecraft:nitwit" : "minecraft:none");
        villagerData.put("type", value.getBiomeType().getJavaId());
        villagerData.put("level", 1);
        output.put("VillagerData", villagerData);
        output.put("Age", value.isBaby() ? -24000 : 0);
        if (value.getCustomName() != null) {
            CompoundTag name = new CompoundTag(1);
            name.put("text", value.getCustomName());
            output.put("CustomName", name);
        }
    }
}
