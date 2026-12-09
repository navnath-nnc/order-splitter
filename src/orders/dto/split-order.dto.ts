import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { OrderSide } from '../domain/split-order';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PortfolioHoldingDto {
  /** Ticker, e.g. AAPL or BRK.B. Normalised to upper case by the service. */
  @ApiProperty({ example: 'AAPL', description: 'Ticker; normalised to upper case' })
  @IsString()
  @Matches(/^[A-Za-z]{1,5}([.-][A-Za-z])?$/, { message: 'symbol must be a valid ticker such as AAPL or BRK.B' })
  symbol: string;

  /** Percentage of the portfolio, (0, 100], up to 4 decimal places. */
  @ApiProperty({
    example: 60,
    description: 'Percent of the portfolio, 0 < weight <= 100, max 4 dp; all weights must sum to 100',
  })
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(100)
  weight: number;

  /** Optional partner-supplied market price; takes priority over the configured fixed price. */
  @ApiPropertyOptional({
    example: 250.1,
    description: 'Partner market price per share (max 6 dp). Overrides the fixed default price',
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 })
  @Min(0.000001)
  @Max(100_000_000)
  price?: number;
}

export class SplitOrderRequestDto {
  /** Partner's identifier for the end user. */
  @ApiProperty({ example: 'user-123' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  userId: string;

  /** BUY to invest the amount, SELL to raise it. */
  @ApiProperty({ enum: OrderSide, example: 'BUY' })
  @IsEnum(OrderSide)
  side: OrderSide;

  /** USD total amount to buy or sell, up to 2 decimal places. */
  @ApiProperty({ example: 100, description: 'Total USD to buy/sell, 0.01 - 100,000,000, max 2 dp' })
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000_000)
  amount: number;

  @ApiProperty({ type: () => [PortfolioHoldingDto], description: '1-100 holdings, no duplicate symbols' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PortfolioHoldingDto)
  portfolio: PortfolioHoldingDto[];
}
