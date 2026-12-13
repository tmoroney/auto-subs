import * as React from "react"
import { Search, X, AlertCircle, Globe, AudioLines, Users, BookText, SlidersHorizontal, Settings, History, RotateCcw, Pencil, Plus, ArrowRight, MoreHorizontal } from "lucide-react"
import { toast } from "@ui-sdk/react/toast"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Chip,
  Dialog,
  DialogActions,
  DialogHeader,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Divider,
  FieldLabel,
  IconButton,
  Input,
  Label,
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  Notice,
  Progress,
  ScrollArea,
  Spinner,
  Textarea,
  Toaster,
  Tooltip,
  MenuSeparator,
  MenuTrigger,
  PillButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  PillSlider,
  Readout,
  Row,
  Rows,
  Segmented,
  Select,
  Slab,
  Stepper,
  Switch,
  TickMeter,
  TickSlider,
} from "@/components/kit"
import { FormatSection, useFormatPreview } from "@/components/panes/setup/format-section"
import { FileDropArea, SourceModeTabs, TimelineTrackSelector } from "@/components/panes/source/source-section"
import { initI18n } from "@/i18n"
import { EditorCardPreview, SubtitleListPreview } from "@/dev/subtitle-list-preview"

initI18n(new URLSearchParams(window.location.search).get("lang") ?? "en")

const DENSITY_MARKS = [4, 12, 20]
const DENSITY_NAMES: Record<number, string> = { 4: "Compact", 12: "Standard", 20: "Relaxed" }

function snap(value: number) {
  return DENSITY_MARKS.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a))
}

/** Dev-only gallery of the kit, opened with `#kit`. Not shipped in builds. */
function KitPreview() {
  const formatPreview = useFormatPreview()
  const [dark, setDark] = React.useState(false)
  const [lines, setLines] = React.useState<"1" | "2">("2")
  const [textCase, setTextCase] = React.useState<"normal" | "upper" | "lower">("normal")
  const [density, setDensity] = React.useState(12)
  const [stepper, setStepper] = React.useState(38)
  const [speakers, setSpeakers] = React.useState(true)
  const [query, setQuery] = React.useState("")
  const [sort, setSort] = React.useState("name")

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
  }, [dark])

  return (
    <div className="min-h-screen bg-background p-8 text-foreground">
      <div className="mx-auto flex max-w-[960px] flex-col gap-6">
        <div className="flex items-end justify-between">
          <div className="flex flex-col gap-1">
            <Label>AutoSubs kit</Label>
            <Readout size={40}>Soft hardware</Readout>
          </div>
          <div className="flex items-center gap-3">
            <Label>Dark</Label>
            <Switch checked={dark} onCheckedChange={setDark} aria-label="Dark mode" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Caption card */}
          <Slab className="flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 pt-4">
              <Label dot="signal">Caption preview</Label>
              <IconButton label="Restore sample text" size="sm">
                <RotateCcw size={14} aria-hidden="true" />
              </IconButton>
            </div>
            <div className="flex h-[180px] items-center justify-center px-8 text-center">
              <span
                className="text-[28px] font-medium leading-tight tracking-tight"
                style={{ textTransform: textCase === "upper" ? "uppercase" : textCase === "lower" ? "lowercase" : "none", maxWidth: lines === "1" ? "100%" : 300 }}
              >
                Every word, right on time.
              </span>
            </div>
            <Divider />
            <div className="flex flex-col gap-5 p-5">
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <Label>Lines</Label>
                  <Segmented
                    aria-label="Lines"
                    value={lines}
                    onValueChange={setLines}
                    options={[
                      { value: "1", label: "1 line" },
                      { value: "2", label: "2 lines" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label>Case</Label>
                  <Segmented
                    aria-label="Case"
                    value={textCase}
                    onValueChange={setTextCase}
                    options={[
                      { value: "normal", label: "Aa", "aria-label": "Normal case" },
                      { value: "upper", label: "AA", "aria-label": "Upper case" },
                      { value: "lower", label: "aa", "aria-label": "Lower case" },
                    ]}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex justify-between">
                  <Label>Text density</Label>
                  <Label strong>{DENSITY_NAMES[density]}</Label>
                </div>
                <TickSlider
                  aria-label="Text density"
                  value={density}
                  onValueChange={setDensity}
                  onValueCommit={(v) => setDensity(snap(v))}
                  min={0}
                  max={24}
                  marks={DENSITY_MARKS}
                  format={(v) => DENSITY_NAMES[snap(v)]}
                />
              </div>
              <PillSlider
                label="Pill slider (saved for later)"
                aria-label="Pill slider"
                value={30}
                onValueCommit={() => {}}
                min={8}
                max={60}
                marks={[27, 38, 49]}
                valueText={(v) => `${v} chars`}
              />
              <div className="flex items-center justify-between">
                <Label>Stepper</Label>
                <Stepper
                  aria-label="Stepper"
                  value={stepper}
                  onValueCommit={setStepper}
                  min={8}
                  max={60}
                  end={<span className="k-stepper-unit">chars</span>}
                  decrementLabel="Shorter lines"
                  incrementLabel="Longer lines"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Chip>No punctuation</Chip>
                <Chip defaultPressed>Censor words</Chip>
                <IconButton label="Edit censored words" size="sm">
                  <Pencil size={13} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          </Slab>

          {/* Rows */}
          <div className="flex flex-col gap-6">
            <Slab>
              <Rows>
                <Row icon={<Globe size={18} />} label="Language" value="English" onClick={() => {}} />
                <Row icon={<AudioLines size={18} />} label="Model" description="Fast and accurate for English" value="Parakeet" onClick={() => {}} />
                <Row
                  icon={<Users size={18} />}
                  label="Speaker labels"
                  value={speakers ? "Auto" : "Off"}
                  mutedValue
                  trailing={<Switch checked={speakers} onCheckedChange={setSpeakers} aria-label="Speaker labels" />}
                />
                <Row icon={<BookText size={18} />} label="Vocabulary" value="Off" mutedValue onClick={() => {}} />
                <Row icon={<SlidersHorizontal size={18} />} label="Advanced" onClick={() => {}} />
              </Rows>
            </Slab>

            <Slab tone="ink" className="flex flex-col gap-4 p-5">
              <div className="flex justify-between">
                <Label dot="signal">In use</Label>
                <Label>700 MB · 2 GB RAM</Label>
              </div>
              <Readout size={40}>Parakeet</Readout>
              <div className="flex gap-8">
                <div className="flex flex-col gap-2">
                  <Label>Accuracy</Label>
                  <TickMeter value={5} size="lg" aria-label="Accuracy" />
                </div>
                <div className="flex flex-col gap-2">
                  <Label>Speed</Label>
                  <TickMeter value={4.5} size="lg" aria-label="Speed" />
                </div>
              </div>
            </Slab>
          </div>
        </div>

        {/* The real caption card, outside Tauri: the formatter falls back to raw text. */}
        <div className="max-w-[440px]">
          <FormatSection {...formatPreview} />
        </div>

        {/* Right pane pieces that run without Tauri. */}
        <div id="source-preview" className="flex max-w-[480px] flex-col gap-3 rounded-[22px] bg-pane p-4">
          <SourceModeTabs audioInputMode="timeline" onAudioInputModeChange={() => {}} onSwitchToTimeline={() => {}} />
          <div className="flex h-[420px] flex-col">
            <TimelineTrackSelector
              selectedIntegration="davinci"
              onRefreshTracks={() => {}}
              inputTracks={[
                { value: "1", label: "Host lav" },
                { value: "2", label: "Guest lav" },
                { value: "3", label: "Music bed" },
                { value: "4", label: "Sound effects" },
              ]}
            />
          </div>
          <FileDropArea selectedFile={null} onFilesChosen={() => {}} className="h-40" />
        </div>

        {/* Buttons and popups */}
        <Slab className="flex flex-col gap-5 p-5">
          <Label>Buttons and popups</Label>
          <div className="flex flex-wrap items-center gap-3">
            <PillButton variant="action" size="lg">
              Generate subtitles
              <ArrowRight size={16} aria-hidden="true" />
            </PillButton>
            <PillButton variant="ink">Ink</PillButton>
            <PillButton variant="outline" mono>
              <Plus size={13} aria-hidden="true" />
              Add files
            </PillButton>
            <PillButton variant="ghost">Ghost</PillButton>
            <PillButton variant="link">
              <RotateCcw size={14} aria-hidden="true" />
              Run again
            </PillButton>
            <IconButton label="Settings">
              <Settings size={16} aria-hidden="true" />
            </IconButton>
            <IconButton label="History">
              <History size={16} aria-hidden="true" />
            </IconButton>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              aria-label="Source"
              defaultValue="file"
              options={[
                { value: "timeline", label: "Timeline" },
                { value: "file", label: "File" },
              ]}
            />
            <Select
              aria-label="Text case"
              defaultValue="normal"
              options={[
                { value: "normal", label: "Normal" },
                { value: "upper", label: "UPPERCASE" },
                { value: "lower", label: "lowercase" },
              ]}
            />
            <Menu>
              <MenuTrigger render={<PillButton variant="outline" />}>
                <MoreHorizontal size={16} aria-hidden="true" />
                Menu
              </MenuTrigger>
              <MenuContent>
                <MenuItem value="rename">Rename</MenuItem>
                <MenuItem value="duplicate">Duplicate</MenuItem>
                <MenuSeparator />
                <MenuItem value="delete">Delete</MenuItem>
              </MenuContent>
            </Menu>
            <Popover>
              <PopoverTrigger render={<PillButton variant="outline" />}>Popover</PopoverTrigger>
              <PopoverContent className="w-[260px] p-4">
                <div className="flex flex-col gap-3">
                  <Label>Speaker 2</Label>
                  <Switch size="sm" defaultChecked aria-label="Fill" />
                </div>
              </PopoverContent>
            </Popover>
            <Dialog>
              <DialogTrigger render={<PillButton variant="outline" />}>Dialog</DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Remove this transcript?</DialogTitle>
                  <DialogDescription>It stays in History for 30 days.</DialogDescription>
                </DialogHeader>
                <DialogActions>
                  <DialogClose render={<PillButton variant="ghost" />}>Cancel</DialogClose>
                  <DialogClose render={<PillButton variant="ink" />}>Remove</DialogClose>
                </DialogActions>
              </DialogContent>
            </Dialog>
          </div>
        </Slab>

        <Slab className="flex flex-col gap-5 p-5">
          <Label dot="signal">Control sizes</Label>
          <div className="flex flex-col gap-3">
            {(["sm", "md", "lg"] as const).map((size) => (
              <div key={size} className="flex flex-wrap items-center gap-2">
                <Label className="w-8">{size}</Label>
                <PillButton size={size} variant="action">Button</PillButton>
                <IconButton size={size} label="Settings">
                  <Settings className="size-4" />
                </IconButton>
                <Select
                  size={size}
                  aria-label={`Select ${size}`}
                  defaultValue="normal"
                  options={[
                    { value: "normal", label: "Normal" },
                    { value: "upper", label: "UPPER" },
                  ]}
                />
                <Segmented
                  size={size}
                  aria-label={`Segmented ${size}`}
                  defaultValue="format"
                  options={[
                    { value: "format", label: "Format" },
                    { value: "speakers", label: "Speakers" },
                  ]}
                />
                <Chip size={size} defaultPressed>
                  Censor
                </Chip>
                <Input size={size} aria-label={`Input ${size}`} placeholder="Input" className="w-32" />
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Label className="w-8">xs</Label>
              <IconButton size="xs" variant="bare" label="Delete caption">
                <Settings className="size-3.5" />
              </IconButton>
              <span className="text-xs text-muted-foreground">Icon buttons inside dense rows only</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="w-8">xl</Label>
              <PillButton size="xl" variant="action">
                Generate subtitles
              </PillButton>
            </div>
          </div>
          <Divider />
          <Label dot="signal">Fields, feedback and alerts</Label>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <FieldLabel htmlFor="kit-name">Speaker name</FieldLabel>
              <Input id="kit-name" placeholder="Speaker 1" />
              <Input
                aria-label="Search subtitles"
                placeholder="Search subtitles"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                start={<Search className="size-4" />}
                end={
                  query ? (
                    <IconButton variant="bare" size="sm" label="Clear" onClick={() => setQuery("")}>
                      <X className="size-4" />
                    </IconButton>
                  ) : null
                }
              />
              <Textarea aria-label="Vocabulary" placeholder="Names and terms the model should know" />
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>Installed</Badge>
                <Badge tone="ink">3</Badge>
                <Badge tone="signal">New</Badge>
                <Badge tone="destructive">Failed</Badge>
                <Spinner />
              </div>
              <Progress value={62} aria-label="Downloading" />
              <Notice tone="destructive" icon={<AlertCircle />}>
                Couldn't save the preset. Check Resolve is open.
              </Notice>
              <ScrollArea className="h-24 rounded-[16px] border">
                <div className="flex flex-col gap-2 p-3 text-sm">
                  {Array.from({ length: 8 }, (_, i) => (
                    <span key={i}>Scrollable line {i + 1}</span>
                  ))}
                </div>
              </ScrollArea>
              <div className="flex flex-wrap items-center gap-2">
                <AlertDialog>
                  <AlertDialogTrigger render={<PillButton variant="outline" />}>Delete transcript</AlertDialogTrigger>
                  <AlertDialogContent>
                    <DialogHeader>
                      <AlertDialogTitle>Delete this transcript?</AlertDialogTitle>
                      <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
                    </DialogHeader>
                    <DialogActions>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
                    </DialogActions>
                  </AlertDialogContent>
                </AlertDialog>
                <Menu>
                  <MenuTrigger render={<PillButton variant="outline" />}>Sort</MenuTrigger>
                  <MenuContent>
                    <MenuRadioGroup value={sort} onValueChange={(value) => setSort(String(value))}>
                      <MenuRadioItem value="name">Name</MenuRadioItem>
                      <MenuRadioItem value="size">Size</MenuRadioItem>
                    </MenuRadioGroup>
                  </MenuContent>
                </Menu>
                <Tooltip label="Shows a toast">
                  <PillButton
                    variant="outline"
                    onClick={() => toast.success("Preset exported", { description: "Saved to Downloads" })}
                  >
                    Toast
                  </PillButton>
                </Tooltip>
              </div>
            </div>
          </div>
        </Slab>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_360px]">
          <SubtitleListPreview />
          <EditorCardPreview />
        </div>
      </div>
      <Toaster />
    </div>
  )
}

export { KitPreview }
