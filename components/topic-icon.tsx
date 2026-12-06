import { Blocks, BookOpen, Braces, Code2, Cpu, FlaskConical, Globe2, Hash, Landmark, LockKeyhole, Users } from 'lucide-react'

const topicIcons: Record<string, typeof Hash> = {
  blockchain: Blocks,
  cryptography: LockKeyhole,
  'developer-tools': Code2,
  programming: Braces,
  'open-source': Globe2,
  governance: Landmark,
  research: FlaskConical,
  technology: Cpu,
  communities: Users,
  tutorials: BookOpen,
}

export function TopicIcon({ slug, index }: { slug: string; index: number }) {
  const Icon = topicIcons[slug] || Hash
  return <span className={`topic-icon topic-icon-${index % 4}`} aria-hidden="true"><Icon size={17} strokeWidth={1.8} /></span>
}
