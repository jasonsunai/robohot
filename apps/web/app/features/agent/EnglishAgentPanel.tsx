import { PUBLIC_INTERFACE_VERSION } from "@aihot/contracts/http-policy";
import { MCP_TOOLS } from "@aihot/contracts/mcp";
import { Address, Block, PanelHead, Step, Steps } from "./parts";
import { CodeBlock } from "./CodeBlock";

export function EnglishAgentPanel({ track, base }: { track: string; base: string }) {
  if (track === "rss") return <>
    <PanelHead label={`RSS · ${PUBLIC_INTERFACE_VERSION}`} title="Follow updates in your feed reader">Copy a feed URL into Reeder, Folo, Inoreader or another RSS reader.</PanelHead>
    <Steps><Step n={1} title="Subscribe to featured updates"><Address url={`${base}/en/feed.xml`} label="Copy" /></Step>
      <Step n={2} title="Choose an edition">{["daily", "weekly", "monthly"].map(kind => <div key={kind} className="mt-4"><span className="capitalize">{kind}</span><Address url={`${base}/en/feed/${kind}.xml`} label="Copy" /></div>)}</Step>
      <Step n={3} title="Browse every update"><Address url={`${base}/en/feed/all.xml`} label="Copy" /></Step></Steps>
  </>;
  if (track === "api") return <>
    <PanelHead label={`REST API · ${PUBLIC_INTERFACE_VERSION}`} title="Read current English coverage with GET">No API key is required. English endpoints include only publishable English content.</PanelHead>
    <Steps><Step n={1} title="Read the selected snapshot"><Address url={`${base}/api/v1/selected/snapshot?lang=en`} label="Copy" /></Step>
      <Step n={2} title="Follow changes"><Address url={`${base}/api/v1/selected/changes?lang=en`} label="Copy" />Save the returned cursor and use it for the next request.</Step>
      <Step n={3} title="Read editions">{["dailies", "weeklies", "monthlies"].map(kind => <Address key={kind} url={`${base}/api/v1/${kind}/latest?lang=en`} label="Copy" />)}</Step></Steps>
    <Block title="Request example"><CodeBlock lang="bash" code={`curl '${base}/api/v1/selected/snapshot?lang=en'`} /></Block>
    <Block id="agent-api-recovery" title="Reference and recovery"><a href="/openapi-v1.json" className="text-accent hover:underline">OpenAPI definition</a><p>Follow the response status and retry guidance. If a changes cursor expires, fetch a new snapshot.</p></Block>
  </>;
  return <>
    <PanelHead label={`MCP · ${PUBLIC_INTERFACE_VERSION}`} title="Connect your Agent to read-only tools">Add the remote MCP endpoint in your client, then request English responses with lang=en.</PanelHead>
    <Steps><Step n={1} title="Add the server"><Address url={`${base}/api/mcp`} label="Copy" /><CodeBlock lang="json" code={JSON.stringify({ mcpServers: { robohot: { url: `${base}/api/mcp` } } }, null, 2)} /></Step>
      <Step n={2} title="Ask for English coverage">Find the latest robotics developments, trending events, or an English daily, weekly or monthly edition.</Step>
      <Step n={3} title="Discover available tools">{MCP_TOOLS.map(tool => <p key={tool.name} className="mono my-2 text-[12.5px]">{tool.name}</p>)}</Step></Steps>
    <Block title="Agent guide"><a href="/api/v1/agent?lang=en" className="text-accent hover:underline">Read the English guide</a></Block>
  </>;
}
