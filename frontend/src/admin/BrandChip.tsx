import type { Brand } from './model'
import { brandStyle } from './brands'
import './BrandChip.css'

/**
 * Small name tag of one of the restaurants sharing the place: on a menu item, a cart line or a kitchen dish.
 * The tiny logo is only for lists with room for it (the menu table). A restaurant with its own colour gets a
 * tag in that colour, so its dishes stand out on a shared order.
 */
export default function BrandChip({ brand, logo = false }: { brand: Brand; logo?: boolean }) {
  return (
    <span
      className={'brand-chip' + (logo && brand.logo ? ' has-logo' : '') + (brand.color ? ' colored' : '')}
      style={brandStyle(brand)}
      title={brand.name}
    >
      {logo && brand.logo && <img src={brand.logo} alt="" />}
      <span>{brand.name}</span>
    </span>
  )
}
