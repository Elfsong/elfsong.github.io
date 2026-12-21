# Keep links shared before the paper was renamed working from a single source.
require 'fileutils'

Jekyll::Hooks.register :site, :post_write do |site|
  {
    'assets/pdf/portbench.pdf' => 'assets/pdf/DragStrip.pdf',
    'news/news_portbench/index.html' => 'news/news_dragstrip/index.html'
  }.each do |legacy, current|
    source = site.in_dest_dir(current)
    next unless File.file?(source)

    destination = site.in_dest_dir(legacy)
    FileUtils.mkdir_p(File.dirname(destination))
    FileUtils.cp(source, destination)
  end
end
