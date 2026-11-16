import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Cable, Search } from 'lucide-react';
import { FREE_DATABASE_PROVIDERS } from '../data/freeDatabases';
import { DbEngineType, FreeDatabaseProvider, LanguageCode } from '../types/parquet';

interface FreeDatabasesDirectoryProps {
  onConnectProvider: (provider: {
    name: string;
    engine: DbEngineType;
    template: string;
  }) => void;
  onLoadRemoteParquetUrl: (url: string) => void | Promise<void>;
  lang: LanguageCode;
}

const CATEGORIES: Array<'All' | FreeDatabaseProvider['category']> = [
  'All',
  'Self-Hosted (Free OSS)',
  'AI / Vector & RAG Data',
  'PostgreSQL',
  'MySQL',
  'SQLite / Edge',
  'NoSQL / Document',
  'Analytical & Parquet',
];

export const FreeDatabasesDirectory: React.FC<FreeDatabasesDirectoryProps> = ({
  onConnectProvider,
  onLoadRemoteParquetUrl,
  lang,
}) => {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [providerFilter, setProviderFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);

  const providerGroups = useMemo(() => {
    const groups = Array.from(new Set(FREE_DATABASE_PROVIDERS.map((p) => p.providerGroup)));
    return ['All', ...groups];
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FREE_DATABASE_PROVIDERS.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (providerFilter !== 'All' && p.providerGroup !== providerFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.providerGroup.toLowerCase().includes(q) ||
        p.bestUseCase.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.highlights.toLowerCase().includes(q) ||
        p.freeQuota.toLowerCase().includes(q)
      );
    });
  }, [category, providerFilter, search]);

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {lang === 'bn'
                ? 'প্রভাইডার অনুযায়ী ফ্রী ডাটাবেইজ ডিরেক্টরি → Apache Parquet (.parquet)'
                : 'Provider-Wise Free Databases → Apache Parquet (.parquet) Vault'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
              {lang === 'bn'
                ? 'আপনার অ্যাপ, মোবাইল, এআই বা অ্যানালিটিক্স প্রজেক্টের জন্য যেকোনো ফ্রী ডাটাবেইজ প্রভাইডার সিলেক্ট করে সরাসরি কানেক্ট করুন এবং সমস্ত ডাটা Apache Parquet (.parquet) হিসেবে স্থায়ীভাবে সংরক্ষণ করুন।'
                : 'Select any free cloud database provider for your web, mobile, edge, or analytics workload—connect in one click and persist all imported tables permanently inside the core Apache Parquet (.parquet) vault.'}
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                lang === 'bn'
                  ? 'প্রভাইডার, ব্যবহার বা কোটা খুঁজুন...'
                  : 'Search provider, use case, quota...'
              }
              className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>

        {/* Category + Provider Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  category === cat
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="provider-group-select"
              className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
            >
              {lang === 'bn' ? 'প্রভাইডার:' : 'Provider:'}
            </label>
            <select
              id="provider-group-select"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              {providerGroups.map((g) => (
                <option key={g} value={g}>
                  {g === 'All' ? (lang === 'bn' ? 'সকল প্রভাইডার' : 'All Providers') : g}
                </option>
              ))}
            </select>
          </div>
        </div>

        {urlError && (
          <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {urlError}
          </div>
        )}

        {/* Providers Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((provider) => (
            <article
              key={provider.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-blue-600 dark:text-blue-400">
                    {provider.providerGroup}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{provider.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{provider.regionSupport}</span>
                </div>

                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {provider.name}
                </h2>

                <div className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                  {provider.bestUseCase}
                </div>

                <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                  {provider.freeQuota}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {provider.highlights}
                </p>

                <div
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate"
                  title={provider.connectionTemplate}
                >
                  {provider.connectionTemplate}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {provider.engine === 'parquet-url' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlError(null);
                      Promise.resolve(
                        onLoadRemoteParquetUrl(
                          provider.sampleFeedUrl || provider.connectionTemplate
                        )
                      ).catch((err) =>
                        setUrlError(
                          err instanceof Error ? err.message : 'Failed to load remote .parquet URL'
                        )
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                  >
                    <Cable className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'bn' ? '.parquet এ আনুন' : 'Pull into .parquet'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onConnectProvider({
                        name: provider.name,
                        engine: provider.engine as DbEngineType,
                        template: provider.sampleFeedUrl || provider.connectionTemplate,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                  >
                    <Cable className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'bn' ? 'সিলেক্ট ও .parquet এ আনুন' : 'Select → Import as .parquet'}
                    </span>
                  </button>
                )}

                <a
                  href={provider.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                >
                  <span>{lang === 'bn' ? 'ফ্রী পোর্টাল' : 'Open Free Portal'}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
};
