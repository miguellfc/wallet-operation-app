import type { ReactNode } from 'react';
import { Linking, Text, View, type StyleProp, type TextStyle } from 'react-native';

import { colors, fonts, spacing, themedStyles } from '@/theme';

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'item'; marker: string; depth: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'rule' };

/**
 * Splits the Markdown of a GitHub release into blocks: headings, list items, paragraphs and rules. Only what release
 * notes use; anything else is shown as plain text.
 */
export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
    paragraph = [];
  };

  const lines = source
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');
  for (const line of lines) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      continue;
    }
    if (/^ {0,3}([-*_])( *\1){2,} *$/.test(line)) {
      flush();
      blocks.push({ kind: 'rule' });
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const indent = item[1].replace(/\t/g, '  ').length;
      const marker = /\d/.test(item[2]) ? item[2].replace(')', '.') : '•';
      blocks.push({ kind: 'item', marker, depth: Math.floor(indent / 2), text: item[3] });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

// Bold, inline code, [text](url), a bare URL, italic with *.
const INLINE = /(\*\*|__)(.+?)\1|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)]+)|\*([^*\s][^*]*?)\*/g;

/** A pull request or issue link reads as #N, as GitHub shows it. */
const issueNumber = (url: string) => /github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/(\d+)/.exec(url)?.[1];

function Link({ url, children }: { url: string; children: ReactNode }) {
  return (
    <Text style={styles.link} accessibilityRole="link" onPress={() => void Linking.openURL(url)}>
      {children}
    </Text>
  );
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    const [, , bold, code, linkText, linkUrl, bareUrl, italic] = match;
    const key = nodes.length;
    if (bold !== undefined) {
      nodes.push(
        <Text key={key} style={styles.bold}>
          {renderInline(bold)}
        </Text>,
      );
    } else if (code !== undefined) {
      nodes.push(
        <Text key={key} style={styles.code}>
          {code}
        </Text>,
      );
    } else if (linkUrl !== undefined) {
      nodes.push(
        <Link key={key} url={linkUrl}>
          {renderInline(linkText)}
        </Link>,
      );
    } else if (bareUrl !== undefined) {
      const number = issueNumber(bareUrl);
      nodes.push(
        <Link key={key} url={bareUrl}>
          {number ? `#${number}` : bareUrl}
        </Link>,
      );
    } else if (italic !== undefined) {
      nodes.push(
        <Text key={key} style={styles.italic}>
          {renderInline(italic)}
        </Text>,
      );
    }
    last = index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type MarkdownTextProps = { source: string; style?: StyleProp<TextStyle> };

/** Shows a release's notes with their Markdown rendered instead of as code. */
export function MarkdownText({ source, style }: MarkdownTextProps) {
  return (
    <View style={styles.blocks}>
      {parseMarkdown(source).map((block, index) => {
        switch (block.kind) {
          case 'heading':
            return (
              <Text
                key={index}
                accessibilityRole="header"
                style={[style, styles.heading, block.level <= 2 && styles.headingLarge]}>
                {renderInline(block.text)}
              </Text>
            );
          case 'item':
            return (
              <View key={index} style={[styles.item, { paddingLeft: block.depth * spacing.lg }]}>
                <Text style={[style, styles.marker]}>{block.marker}</Text>
                <Text style={[style, styles.itemText]}>{renderInline(block.text)}</Text>
              </View>
            );
          case 'rule':
            return <View key={index} style={styles.rule} />;
          default:
            return (
              <Text key={index} style={style}>
                {renderInline(block.text)}
              </Text>
            );
        }
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  blocks: { gap: spacing.sm },
  heading: { fontFamily: fonts.semiBold, color: colors.textPrimary, marginTop: spacing.xs },
  headingLarge: { fontSize: 15 },
  item: { flexDirection: 'row', gap: spacing.sm },
  marker: { minWidth: 10 },
  itemText: { flex: 1 },
  bold: { fontFamily: fonts.semiBold, color: colors.textPrimary },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: 'monospace', color: colors.textPrimary },
  link: { color: colors.textAccent, textDecorationLine: 'underline' },
  rule: { height: 1, backgroundColor: colors.divider, marginVertical: spacing.xs },
}));
