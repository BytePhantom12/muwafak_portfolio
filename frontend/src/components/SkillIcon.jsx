import { FaCode } from 'react-icons/fa';
import { normalizeSkillItem, isImageUrl } from '../utils/skillUtils';
import { getIconComponent } from '../utils/iconMap';
import { cloudinaryUrl, cloudinarySrcSet, IMAGE_SIZES } from '../utils/cloudinary';

export default function SkillIcon({
  skill,
  className = 'w-11 h-11',
  imageClassName = 'object-contain',
  style,
}) {
  const normalizedSkill = normalizeSkillItem(skill, skill?.category, skill?.color);

  if (normalizedSkill.iconType === 'image') {
    const imageUrl = normalizedSkill.icon?.url || (isImageUrl(normalizedSkill.icon) ? normalizedSkill.icon : null);

    if (imageUrl) {
      return (
        <img
          // Skill icons render at ~44px but are uploaded at whatever size the source had.
          src={cloudinaryUrl(imageUrl, { width: IMAGE_SIZES.skillIcon, crop: 'limit' })}
          srcSet={cloudinarySrcSet(imageUrl, { widths: [32, 44], crop: 'limit' })}
          sizes="44px"
          alt={normalizedSkill.name}
          className={`${className} ${imageClassName}`.trim()}
          style={style}
        />
      );
    }
  }

  const Icon = getIconComponent(normalizedSkill.icon) || FaCode;

  return <Icon className={className} style={style} />;
}