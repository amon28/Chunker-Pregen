package com.hivemc.chunker.conversion.encoding.bedrock.v1_26_70.writer;

import com.hivemc.chunker.conversion.encoding.base.Converter;
import com.hivemc.chunker.conversion.encoding.bedrock.base.resolver.BedrockResolvers;
import com.hivemc.chunker.conversion.encoding.bedrock.base.writer.BedrockChunkWriter;
import com.hivemc.chunker.conversion.encoding.bedrock.base.writer.BedrockWorldWriter;
import com.hivemc.chunker.conversion.intermediate.column.ChunkerColumn;
import com.hivemc.chunker.conversion.intermediate.world.Dimension;
import org.iq80.leveldb.DB;

public class ColumnWriter extends com.hivemc.chunker.conversion.encoding.bedrock.v1_26_60.writer.ColumnWriter {
    public ColumnWriter(BedrockWorldWriter parent, Converter converter, BedrockResolvers resolvers, DB database, Dimension dimension) {
        super(parent, converter, resolvers, database, dimension);
    }

    @Override
    public BedrockChunkWriter createChunkWriter(ChunkerColumn column) {
        return new ChunkWriter(converter, resolvers, database, dimension, column);
    }

    @Override
    protected byte getBlendingVersion() {
        // Bedrock 1.26.70 writes blending version 12 in the chunks it generates itself. An older version makes the
        // game reshape terrain it generates next to converted chunks, which leaves a visible seam at the edge.
        return 12;
    }
}
