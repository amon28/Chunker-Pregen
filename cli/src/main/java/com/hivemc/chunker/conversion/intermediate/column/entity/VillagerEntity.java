package com.hivemc.chunker.conversion.intermediate.column.entity;

import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerEntityType;
import com.hivemc.chunker.conversion.intermediate.column.entity.type.ChunkerVanillaEntityType;
import org.jetbrains.annotations.Nullable;

import java.util.Objects;

/**
 * Represents a villager. Professions other than nitwit are not carried over (trades can't be converted), so
 * employed villagers become jobless and find a new job site in the output world.
 */
public class VillagerEntity extends Entity {
    private boolean nitwit;
    private boolean baby;
    private VillagerBiomeType biomeType = VillagerBiomeType.PLAINS;
    @Nullable
    private String customName;

    @Override
    public ChunkerEntityType getEntityType() {
        return ChunkerVanillaEntityType.VILLAGER;
    }

    public boolean isNitwit() {
        return nitwit;
    }

    public void setNitwit(boolean nitwit) {
        this.nitwit = nitwit;
    }

    public boolean isBaby() {
        return baby;
    }

    public void setBaby(boolean baby) {
        this.baby = baby;
    }

    public VillagerBiomeType getBiomeType() {
        return biomeType;
    }

    public void setBiomeType(VillagerBiomeType biomeType) {
        this.biomeType = biomeType;
    }

    public @Nullable String getCustomName() {
        return customName;
    }

    public void setCustomName(@Nullable String customName) {
        this.customName = customName;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof VillagerEntity that)) return false;
        if (!super.equals(o)) return false;
        return nitwit == that.nitwit && baby == that.baby && biomeType == that.biomeType && Objects.equals(customName, that.customName);
    }

    @Override
    public int hashCode() {
        return Objects.hash(super.hashCode(), nitwit, baby, biomeType, customName);
    }

    /**
     * The biome look of a villager, with the Java type id and the Bedrock mark variant / component group.
     */
    public enum VillagerBiomeType {
        PLAINS("minecraft:plains", 0, null),
        DESERT("minecraft:desert", 1, "desert_villager"),
        JUNGLE("minecraft:jungle", 2, "jungle_villager"),
        SAVANNA("minecraft:savanna", 3, "savanna_villager"),
        SNOW("minecraft:snow", 4, "snow_villager"),
        SWAMP("minecraft:swamp", 5, "swamp_villager"),
        TAIGA("minecraft:taiga", 6, "taiga_villager");

        private final String javaId;
        private final int bedrockMarkVariant;
        @Nullable
        private final String bedrockGroup;

        VillagerBiomeType(String javaId, int bedrockMarkVariant, @Nullable String bedrockGroup) {
            this.javaId = javaId;
            this.bedrockMarkVariant = bedrockMarkVariant;
            this.bedrockGroup = bedrockGroup;
        }

        public String getJavaId() {
            return javaId;
        }

        public int getBedrockMarkVariant() {
            return bedrockMarkVariant;
        }

        public @Nullable String getBedrockGroup() {
            return bedrockGroup;
        }

        public static VillagerBiomeType fromJava(@Nullable String id) {
            if (id == null) return PLAINS;
            for (VillagerBiomeType type : values()) {
                if (type.javaId.equals(id) || type.javaId.equals("minecraft:" + id)) return type;
            }
            return PLAINS;
        }

        public static VillagerBiomeType fromBedrock(int markVariant) {
            for (VillagerBiomeType type : values()) {
                if (type.bedrockMarkVariant == markVariant) return type;
            }
            return PLAINS;
        }
    }
}
