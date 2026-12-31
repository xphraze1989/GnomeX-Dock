import Adw from 'gi://Adw';

/** Shell 51 supplies an Adw.PreferencesWindow and checks its visible page.
 * Keep its actual page stack, search and subpage navigation. Libadwaita
 * doesn't expose a switcher-position setting, so isolate the template
 * access here and leave the native navigation intact on unknown layouts. */
export function installSidebar(window, title) {
    if (!Adw.ViewSwitcherSidebar)
        return;
    const child = name => window.get_template_child(Adw.PreferencesWindow.$gtype, name);
    const pages = child('pages_stack');
    const root = child('breakpoint_bin');
    const switcher = child('view_switcher');
    const heading = child('title');
    const search = child('search_button');
    if (!(pages instanceof Adw.ViewStack) || !(pages.get_parent() instanceof Adw.ToolbarView) ||
        !(root?.child instanceof Adw.ToolbarView) || !switcher || !heading || !search)
        return;

    const sidebar = new Adw.ViewSwitcherSidebar({stack: pages});
    const navigation = new Adw.ToolbarView({content: sidebar});
    navigation.add_top_bar(new Adw.HeaderBar());
    const split = new Adw.NavigationSplitView({
        min_sidebar_width: 224, max_sidebar_width: 280, sidebar_width_fraction: 0.27,
        sidebar: new Adw.NavigationPage({title, child: navigation}),
    });

    // The stock window switches between header tabs and a bottom bar as
    // it resizes. Suppress both without disconnecting its search results.
    switcher.visible = false;
    pages.get_parent().reveal_bottom_bars = false;
    const content = root.child;
    root.child = null;
    const detail = new Adw.NavigationPage({title: pages.visible_child.title, child: content});
    split.content = detail;
    root.child = split;

    const syncTitle = () => {
        if (pages.visible_child)
            heading.title = detail.title = pages.visible_child.title;
    };
    pages.connect('notify::visible-child', syncTitle);
    syncTitle();
    sidebar.connect('activated', () => {
        search.active = false;
        split.show_content = true;
    });
    search.connect('notify::active', () => {
        if (search.active)
            split.show_content = true;
    });
    split.connect('notify::collapsed', () => {
        sidebar.mode = split.collapsed ? Adw.SidebarMode.PAGE : Adw.SidebarMode.SIDEBAR;
    });
    const compact = Adw.Breakpoint.new(Adw.BreakpointCondition.parse('max-width: 680sp'));
    compact.add_setter(split, 'collapsed', true);
    window.set_size_request(360, 280);
    window.add_breakpoint(compact);
}
