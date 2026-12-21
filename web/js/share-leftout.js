// Pure text work, so it runs under plain node for the tests.

/** What a note refers to that a shared page does not carry (looked up in the text, code excluded). */
export function leftOut(body) {
  const text = body.replace(/^[ \t]*(`{3,}|~{3,})[\s\S]*?(^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm, "").replace(/`[^`\n]*`/g, "");
  const count = (re) => (text.match(re) || []).length;
  let localFiles = 0, privateLinks = 0, remoteImages = 0;
  for (const m of text.matchAll(/(!?)\[(?:[^\][]|\[[^\]]*\])*\]\(\s*<?([^)\s>]*)/g)) {
    const [, bang, href] = m;
    if (bang) {
      if (/^https?:/i.test(href)) remoteImages++;
      else if (!/\.attachments\/[a-f0-9]{64}\.(png|jpg|gif|webp|svg)$/.test(href) && !/^data:/i.test(href)) localFiles++;
    } else if (!/^(https?:|mailto:|#)/i.test(href)) {
      if (/^[a-z][\w+.-]+:/i.test(href)) privateLinks++; else localFiles++;
    }
  }
  return { remoteImages, localFiles, privateLinks, embeds: count(/!\[\[[^\]\n]+\]\]/g), wikiLinks: count(/(?<!!)\[\[[^\]\n]+\]\]/g) };
}
