import { useState, useEffect, useRef } from 'react'

export interface SelectableTag {
  id: string
  name: string
}

interface TagSelectorProps {
  /**
   * Identifies what the tags belong to (a Fizzy account slug, a GitHub
   * repository). Tags reload when it changes. Null means nothing is selected.
   */
  sourceKey: string | null
  /** Loads the tags for sourceKey */
  loadTags: (sourceKey: string) => Promise<SelectableTag[]>
  /** Plural noun shown in messages, e.g. "tags" or "labels" */
  noun?: string
  selectedTagIds: string[]
  onTagsChange: (tagIds: string[]) => void
  disabled?: boolean
}

export function TagSelector({
  sourceKey,
  loadTags: fetchTags,
  noun = 'tags',
  selectedTagIds,
  onTagsChange,
  disabled,
}: TagSelectorProps) {
  const [loading, setLoading] = useState(false)
  const [tags, setTags] = useState<SelectableTag[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (sourceKey) {
      loadTags()
    } else {
      setTags([])
    }
  }, [sourceKey])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const loadTags = async () => {
    if (!sourceKey) return

    setLoading(true)
    setError(null)

    try {
      const fetchedTags = await fetchTags(sourceKey)
      setTags(fetchedTags)
    } catch (err) {
      console.error(`Failed to load ${noun}:`, err)
      setError(`Failed to load ${noun}`)
    } finally {
      setLoading(false)
    }
  }

  const toggleTag = (tagId: string) => {
    if (disabled) return
    
    if (selectedTagIds.includes(tagId)) {
      onTagsChange(selectedTagIds.filter(id => id !== tagId))
    } else {
      onTagsChange([...selectedTagIds, tagId])
    }
  }

  const selectedTags = tags.filter(tag => selectedTagIds.includes(tag.id))

  if (loading) {
    return (
      <div className="tag-selector loading">
        <div className="spinner-small" />
        <span>Loading {noun}...</span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="tag-selector error">
        <span className="error-text">{error}</span>
      </div>
    )
  }

  if (!sourceKey) {
    return (
      <div className="tag-selector empty">
        <span>Select a destination first</span>
      </div>
    )
  }

  if (tags.length === 0) {
    return (
      <div className="tag-selector empty">
        <span>No {noun} available</span>
      </div>
    )
  }

  return (
    <div className="tag-selector" ref={containerRef}>
      <div 
        className={`tag-selector-input ${isOpen ? 'open' : ''} ${disabled ? 'disabled' : ''}`}
        onClick={() => !disabled && setIsOpen(!isOpen)}
      >
        {selectedTags.length > 0 ? (
          <div className="selected-tags">
            {selectedTags.map(tag => (
              <span 
                key={tag.id} 
                className="tag-chip"
              >
                {tag.name}
                <button 
                  className="tag-remove"
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleTag(tag.id)
                  }}
                >
                  &times;
                </button>
              </span>
            ))}
          </div>
        ) : (
          <span className="placeholder">Click to select {noun}...</span>
        )}
        <span className="dropdown-arrow">{isOpen ? '\u25B2' : '\u25BC'}</span>
      </div>

      {isOpen && (
        <div className="tag-dropdown">
          {tags.map(tag => (
            <label 
              key={tag.id} 
              className={`tag-option ${selectedTagIds.includes(tag.id) ? 'selected' : ''}`}
            >
              <input
                type="checkbox"
                checked={selectedTagIds.includes(tag.id)}
                onChange={() => toggleTag(tag.id)}
                disabled={disabled}
              />
              <span className="tag-name">{tag.name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
