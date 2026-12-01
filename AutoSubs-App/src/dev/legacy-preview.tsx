import * as React from "react"
import { PillButton } from "@/components/kit"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ModelList } from "@/components/settings/model-list"
import { models } from "@/lib/models"
import { EditorConnectCardView, type Editor, type EditorInfo } from "@/components/layout/editor-picker"

const sampleEditor = (productName: string, logo: string, description: string, helperText: string): EditorInfo => ({
  productName,
  logo,
  description,
  helperText,
  connected: false,
  connectedText: "Connected",
  disconnectedText: "Disconnected",
  refresh: () => new Promise((resolve) => setTimeout(resolve, 600)),
})

const SAMPLE_EDITORS: Record<Editor, EditorInfo> = {
  davinci: sampleEditor("DaVinci Resolve", "/davinci-resolve-logo.png", "Workspace Scripts integration", "Open Resolve, then run Workspace \u2192 Scripts \u2192 AutoSubs."),
  premiere: sampleEditor("Premiere Pro", "/premiere-logo.png", "Adobe extension integration", "Open Premiere Pro to connect automatically."),
  aftereffects: sampleEditor("After Effects", "/aftereffects-logo.png", "Adobe extension integration", "Open After Effects to connect automatically."),
}

function EditorCardPreview() {
  const [editor, setEditor] = React.useState<Editor>("premiere")
  return (
    <div id="editor-card" className="flex h-[640px] w-[400px] flex-col rounded-slab bg-background p-4">
      <EditorConnectCardView editors={SAMPLE_EDITORS} active={SAMPLE_EDITORS[editor]} selected={editor} onSelect={setEditor} />
    </div>
  )
}

/** The rebuilt shadcn-API components, to check they open, close and look right. */
export function LegacyPreview() {
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [alertOpen, setAlertOpen] = React.useState(false)
  const [tab, setTab] = React.useState("a")
  const [value, setValue] = React.useState("middle")
  const [selectedModel, setSelectedModel] = React.useState(0)
  const [downloads, setDownloads] = React.useState<string[]>([])
  const sampleModels = React.useMemo(
    () => models.map((m, i) => ({ ...m, isDownloaded: i < 3 || downloads.includes(m.value) })),
    [downloads],
  )
  return (
    <>
    <EditorCardPreview />
    <div id="models" className="flex h-[720px] w-[400px] flex-col rounded-slab bg-background p-3.5">
      <ModelList
        modelsState={sampleModels}
        selectedModelIndex={selectedModel}
        selectedLanguage="en"
        onSelectModel={setSelectedModel}
        onDownloadModel={(model) => setDownloads((current) => [...current, model.value])}
        onDeleteModel={() => {}}
        onRemoveImported={() => {}}
        downloadingModel={null}
        downloadProgress={0}
      />
    </div>
    <div id="legacy" className="flex flex-wrap items-center gap-3 rounded-slab border bg-card p-5">
      <Badge>Badge</Badge>
      <Badge variant="secondary">3 models</Badge>
      <Input className="w-40" placeholder="Search" />
      <Checkbox defaultChecked aria-label="Check" />
      <Progress value={40} className="w-32" />
      <Tooltip>
        <TooltipTrigger asChild>
          <PillButton variant="outline" id="legacy-tooltip">Tooltip</PillButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">Hello</TooltipContent>
      </Tooltip>
      <Popover>
        <PopoverTrigger asChild>
          <PillButton variant="outline" id="legacy-popover">Popover</PillButton>
        </PopoverTrigger>
        <PopoverContent align="start">Popover body</PopoverContent>
      </Popover>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PillButton variant="outline" id="legacy-menu">Menu</PillButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => console.log("rename")}>Rename</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <a href="#legacy">Link item</a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Select value={value} onValueChange={setValue}>
        <SelectTrigger className="w-40" id="legacy-select">
          <SelectValue placeholder="Pick" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="middle">Middle letters</SelectItem>
          <SelectItem value="whole">Whole word</SelectItem>
        </SelectContent>
      </Select>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="a">Source</TabsTrigger>
          <TabsTrigger value="b">Translate</TabsTrigger>
        </TabsList>
      </Tabs>
      <PillButton variant="outline" id="legacy-dialog" onClick={() => setDialogOpen(true)}>Dialog</PillButton>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Preferences for the app.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="h-24">
            {Array.from({ length: 12 }, (_, i) => (
              <p key={i} className="text-sm">Row {i + 1}</p>
            ))}
          </ScrollArea>
          <DialogFooter>
            <PillButton variant="action" onClick={() => setDialogOpen(false)}>Done</PillButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PillButton variant="outline" id="legacy-alert" onClick={() => setAlertOpen(true)}>Alert</PillButton>
      <AlertDialog open={alertOpen} onOpenChange={setAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete preset?</AlertDialogTitle>
            <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => console.log("deleted")}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    </>
  )
}
