import { serviceName, type CodegenConfig } from './codegen.types.js';
import type { GeneratedFile } from './render-server.js';

/** 两个输入均为整数，乘积始终在 JavaScript 安全整数范围内。 */
const limit = 1_000_000;

export function calculationFiles(
  c: CodegenConfig,
  name: string,
): GeneratedFile[] {
  const id = serviceName(c);
  const base = `src/modules/${c.module}`;
  return [
    {
      project: 'server',
      path: `${base}/service/${id}.service.ts`,
      content: `import { z } from 'zod';
import { JimMethod, JimService } from '../../../core/services/index.js';

// 仅接受显式输入，不读取实体、会话或数据库。单位值使用整数，如克或分。
@JimService({name: ${JSON.stringify(id)}, version: '1.0.0', contract: '1'})
export class ${name}Service {
  @JimMethod({
    pure: true,
    input: z.strictObject({
      quantity: z.int().positive().max(${limit}),
      unitValue: z.int().positive().max(${limit}),
    }),
    output: z.strictObject({ total: z.int().positive() }),
    sample: { quantity: 3, unitValue: 125 },
  })
  async calculate(input: { quantity: number; unitValue: number }) {
    return { total: input.quantity * input.unitValue };
  }
}
`,
    },
    {
      project: 'server',
      path: `${base}/dto/${c.business}-calculation.dto.ts`,
      content: `import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min, Max } from 'class-validator';

export class ${name}CalculationBody {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: ${limit}, example: 3 })
  @IsInt() @Min(1) @Max(${limit})
  quantity!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: ${limit}, example: 125, description: '单位值，使用克、分等整数单位' })
  @IsInt() @Min(1) @Max(${limit})
  unitValue!: number;
}

export class ${name}CalculationResult {
  @ApiProperty({ type: 'integer', minimum: 1, example: 375 })
  total!: number;
}
`,
    },
  ];
}
